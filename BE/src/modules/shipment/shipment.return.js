import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { getInt, isOn } from '../../lib/params.js';
import { notifyOrder } from '../../lib/notify.js';
import { conflict, notFound } from '../../utils/errors.js';
import { createRefund, refundAmountForOrder } from '../refund/index.js';
import { releaseDiscountCode } from '../discount/index.js';
import { PAYMENT_STATUS, ORDER_STATUS, MOVEMENT_TYPE, MOVEMENT_REF } from '../../constants.js';
import { recordMovement } from '../inventory/index.js';
import { raiseException, RETURN_AWAITING_AUTO_CLOSE_DAYS } from '../../lib/exception.js';

export async function moveToPendingInspection(conn, orderId, actor, reason, lines) {
  const items = lines ?? (await query('SELECT editionId, quantity FROM OrderItem WHERE orderId = ? ORDER BY editionId', [orderId], conn));
  for (const it of items) {
    await query('UPDATE Inventory SET qtyPendingInspection = qtyPendingInspection + ? WHERE editionId = ?', [it.quantity, it.editionId], conn);
    const [{ qtyOnHand }] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [it.editionId], conn);
    await recordMovement(conn, {
      editionId: it.editionId,
      type: MOVEMENT_TYPE.RETURN_TO_WAREHOUSE,
      quantity: it.quantity,
      qtyAfter: qtyOnHand,
      refType: MOVEMENT_REF.ORDER,
      refId: orderId,
      reason,
      actor,
    });
  }
}

export async function confirmReturnedToWarehouse(actor, orderId) {
  return withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    if (!o) throw notFound('Không tìm thấy đơn hàng');
    if (o.orderStatus !== ORDER_STATUS.RETURNED) throw conflict('Đơn hàng chưa hoàn về', 'ORDER_NOT_RETURNED', { orderStatus: o.orderStatus });
    await moveToPendingInspection(conn, orderId, actor, 'Hàng hoàn về, chờ kiểm');
    await query(
      `UPDATE ExceptionItem SET status = 'AUTO_RESOLVED', resolution = 'Đã xác nhận hàng về kho', resolvedAt = NOW()
        WHERE type = 'RETURN_AWAITING_RECEIPT' AND refId = ? AND status IN ('OPEN','IN_PROGRESS')`,
      [orderId],
      conn,
    );
    let refund = false;
    const txn = o.paymentStatus === PAYMENT_STATUS.PAID ? await refundAmountForOrder(conn, orderId) : null;
    if (txn) {
      const [ship] = await query(`SELECT shippingFee, returnFee FROM Shipment WHERE orderId = ? AND direction = 'FORWARD'`, [orderId], conn);
      const fwd = (await isOn('RETURNED_DEDUCT_SHIPPING')) ? Number(ship?.shippingFee ?? o.shippingFee) : 0;
      const back = (await isOn('RETURNED_DEDUCT_RETURN_FEE')) ? Number(ship?.returnFee ?? 0) : 0;
      const deduct = Math.min(fwd + back, txn.amount);
      const amount = txn.amount - deduct;
      if (amount > 0) {
        await createRefund(conn, { order: o, transactionId: txn.transactionId, source: 'RETURNED_TO_WAREHOUSE', amount });
        refund = true;
      }
    }
    await query(
      `UPDATE Orders SET orderStatus='RETURNED_TO_WAREHOUSE', completedAt=NOW(), paymentStatus = ? WHERE orderId=?`,
      [refund ? 'REFUND_PENDING' : o.paymentStatus, orderId],
      conn,
    );
    await releaseDiscountCode(conn, orderId);
    await notifyOrder(conn, o, 'RETURNED', { refund });
    await audit(conn, {
      actorId: actor?.accountId ?? null,
      action: 'RETURNED_TO_WAREHOUSE',
      entityType: 'ORDER',
      entityId: orderId,
    });
    return { orderId, orderStatus: 'RETURNED_TO_WAREHOUSE', refundPending: refund };
  });
}

export async function flagReturnedAwaitingReceipt() {
  const days = await getInt('RETURNED_AUTO_RECEIVE_DAYS');
  const rows = await query(
    `SELECT o.orderId, o.orderCode FROM Orders o JOIN Shipment s ON s.orderId = o.orderId AND s.direction = 'FORWARD'
      WHERE o.orderStatus = 'RETURNED' AND s.updatedAt < NOW() - INTERVAL ? DAY LIMIT 100`,
    [days],
  );
  let flagged = 0;
  for (const r of rows) {
    const id = await raiseException(null, {
      type: 'RETURN_AWAITING_RECEIPT',
      refType: 'ORDER',
      refId: r.orderId,
      level: 0,
      detail: `Đơn ${r.orderCode} GHN báo hoàn quá ${days} ngày, cần quét sách và xác nhận về kho`,
      autoCloseDays: RETURN_AWAITING_AUTO_CLOSE_DAYS,
      ignoreDuplicate: true,
    });
    if (id) flagged += 1;
  }
  return { flagged };
}
