import { query, withTx } from '../../db.js';
import { audit, auditSystem } from '../../lib/audit.js';
import { getInt, getList, isOn } from '../../lib/params.js';
import { notifyOrder } from '../../lib/notify.js';
import { badRequest, conflict, notFound } from '../../utils/errors.js';
import { partialRefundAmount, shippingRefund, shipBackReimbursement } from './returns.amount.js';
import { uuid } from '../../utils/security.js';
import { createRefund, refundAmountForOrder } from '../refund/index.js';
import { releaseDiscountCode } from '../discount/index.js';
import { moveToPendingInspection, scheduleShipment } from '../shipment/index.js';
import { createExchangeOrder } from './returns.exchange.js';
import { cancelPickup, hasPickup, schedulePickup } from './returns.pickup.js';
import { ORDER_STATUS, PAYMENT_STATUS } from '../../constants.js';
import { logger } from '../../lib/logger.js';

const SHOP_FAULT_REASONS = ['DEFECT', 'WRONG_ITEM', 'DAMAGED_IN_TRANSIT', 'MISSING_ITEM'];
export const RETURN_REASONS = [...SHOP_FAULT_REASONS, 'CHANGED_MIND'];

export async function createReturn(customerId, { orderId, reason, imageUrls, items: requested, resolution = 'REFUND' }) {
  const created = await withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? AND customerId = ? FOR UPDATE', [orderId, customerId], conn);
    if (!o) throw notFound('Không tìm thấy đơn hàng');
    const items = await query(
      `SELECT oi.orderItemId, oi.quantity, e.format, e.conditionType FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId WHERE oi.orderId = ?`,
      [orderId],
      conn,
    );
    if (!items.length) throw conflict('Chỉ đổi trả đơn sách giấy', 'RETURN_NOT_ALLOWED');
    const paid = [PAYMENT_STATUS.PAID, PAYMENT_STATUS.COD_COLLECTED].includes(o.paymentStatus);
    if (o.orderStatus !== ORDER_STATUS.COMPLETED || !paid) throw conflict('Đơn hàng chưa ở trạng thái có thể đổi trả', 'RETURN_NOT_ALLOWED');
    if (reason === 'CHANGED_MIND') {
      if (!(await isOn('RETURN_CHANGED_MIND_ENABLED'))) throw conflict('Cửa hàng không nhận đổi trả vì đổi ý', 'RETURN_CHANGED_MIND_DISABLED');
      if (resolution === 'EXCHANGE') throw conflict('Đổi ý chỉ được hoàn tiền, không đổi sách', 'RETURN_CHANGED_MIND_REFUND_ONLY');
    }
    const days = await getInt(reason === 'CHANGED_MIND' ? 'RETURN_CHANGED_MIND_DAYS' : 'RETURN_WINDOW_DAYS');
    const [{ expired }] = await query('SELECT ? < NOW() - INTERVAL ? DAY AS expired', [o.completedAt, days], conn);
    if (expired) throw conflict(`Đã quá ${days} ngày kể từ khi giao hàng`, 'RETURN_WINDOW_EXPIRED');
    const [dup] = await query(`SELECT returnId FROM ReturnRequest WHERE orderId = ? AND status <> 'REJECTED'`, [orderId], conn);
    if (dup) throw conflict('Đơn hàng đã có yêu cầu đổi trả', 'RETURN_EXISTS');
    const picked = requested ?? items.map((i) => ({ orderItemId: i.orderItemId, quantity: i.quantity }));
    const byId = new Map(items.map((i) => [i.orderItemId, i.quantity]));
    if (
      new Set(picked.map((p) => p.orderItemId)).size !== picked.length ||
      picked.some((p) => !(p.quantity >= 1 && p.quantity <= (byId.get(p.orderItemId) ?? 0)))
    )
      throw badRequest('Danh sách hàng trả không hợp lệ', 'RETURN_BAD_ITEMS');
    const used = new Set(items.filter((i) => i.conditionType === 'USED').map((i) => i.orderItemId));
    if (['CHANGED_MIND', 'DEFECT'].includes(reason) && picked.some((p) => used.has(p.orderItemId)))
      throw conflict('Sách cũ không áp dụng đổi trả vì đổi ý hoặc lỗi sách', 'RETURN_USED_BOOK');
    const returnId = uuid();
    await query(
      `INSERT INTO ReturnRequest (returnId, orderId, customerId, reason, imageUrls, resolution) VALUES (?,?,?,?,?,?)`,
      [returnId, orderId, customerId, reason, imageUrls?.length ? JSON.stringify(imageUrls) : null, resolution],
      conn,
    );
    for (const p of picked) await query('INSERT INTO ReturnItem (returnId, orderItemId, quantity) VALUES (?,?,?)', [returnId, p.orderItemId, p.quantity], conn);
    const auto = await autoApprove(conn, o, { returnId, reason, hasImages: !!imageUrls?.length });
    return { returnId, orderId, resolution, status: auto ? 'APPROVED' : 'PENDING', ...(auto && { autoApproved: true, shipBackDueAt: auto.dueAt }) };
  });
  if (created.autoApproved) schedulePickup(created.returnId);
  return created;
}

async function applyApprove(conn, returnId, o, staffId) {
  const [{ resolution }] = await query('SELECT resolution FROM ReturnRequest WHERE returnId = ?', [returnId], conn);
  const days = await getInt('RETURN_SHIP_BACK_DAYS');
  await query(
    `UPDATE ReturnRequest SET status = 'APPROVED', inspectedBy = ?, inspectedAt = NOW(), shipBackDueAt = NOW() + INTERVAL ? DAY WHERE returnId = ?`,
    [staffId, days, returnId],
    conn,
  );
  const [{ dueAt }] = await query('SELECT shipBackDueAt AS dueAt FROM ReturnRequest WHERE returnId = ?', [returnId], conn);
  await notifyOrder(conn, o, 'RETURN_APPROVED', { dueAt, exchange: resolution === 'EXCHANGE' });
  return { dueAt };
}

async function autoApprove(conn, o, { returnId, reason, hasImages }) {
  if (!hasImages || !(await isOn('RETURN_AUTO'))) return null;
  const [reasons, maxAmount, maxPer] = await Promise.all([getList('RETURN_AUTO_REASONS'), getInt('RETURN_AUTO_MAX_AMOUNT'), getInt('RETURN_AUTO_MAX_PER_90D')]);
  if (!reasons.includes(reason) || o.totalAmount > maxAmount) return null;
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM ReturnRequest WHERE customerId = ? AND returnId <> ? AND createdAt > NOW() - INTERVAL 90 DAY`,
    [o.customerId, returnId],
    conn,
  );
  if (Number(n) > maxPer) return null;
  const r = await applyApprove(conn, returnId, o, null);
  await auditSystem(conn, {
    rule: 'RETURN_AUTO',
    params: { reasons, maxAmount, maxPer },
    action: 'RETURN_APPROVE',
    entityType: 'RETURN',
    entityId: returnId,
    newValue: { priorRequests: Number(n), amount: o.totalAmount },
  });
  return r;
}

async function lockPending(conn, returnId, from) {
  const [r] = await query('SELECT * FROM ReturnRequest WHERE returnId = ? FOR UPDATE', [returnId], conn);
  if (!r) throw notFound('Không tìm thấy yêu cầu đổi trả');
  if (r.status !== from) throw conflict('Yêu cầu không ở trạng thái phù hợp', 'RETURN_BAD_STATE', { status: r.status });
  const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [r.orderId], conn);
  return { r, o };
}

export async function approveReturn(actor, returnId) {
  const approved = await withTx(async (conn) => {
    const { o } = await lockPending(conn, returnId, 'PENDING');
    const { dueAt } = await applyApprove(conn, returnId, o, actor.staffId);
    await audit(conn, { actorId: actor.accountId, action: 'RETURN_APPROVE', entityType: 'RETURN', entityId: returnId });
    return { returnId, status: 'APPROVED', shipBackDueAt: dueAt };
  });
  schedulePickup(returnId);
  return approved;
}

export async function rejectReturn(actor, returnId, note) {
  return withTx(async (conn) => {
    const { o } = await lockPending(conn, returnId, 'PENDING');
    await query(
      `UPDATE ReturnRequest SET status = 'REJECTED', inspectedBy = ?, inspectedAt = NOW(), inspectionNote = ? WHERE returnId = ?`,
      [actor.staffId, note, returnId],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'RETURN_REJECT', entityType: 'RETURN', entityId: returnId, reason: note });
    await notifyOrder(conn, o, 'RETURN_REJECTED', { note });
    return { returnId, status: 'REJECTED' };
  });
}

export async function receiveReturn(actor, returnId, { note, shipBackFee, resolution } = {}) {
  const result = await withTx(async (conn) => {
    const { r, o } = await lockPending(conn, returnId, 'APPROVED');
    const customerFault = !SHOP_FAULT_REASONS.includes(r.reason);
    const exchange = !customerFault && (resolution ?? r.resolution) === 'EXCHANGE';
    const txn = o.paymentStatus === PAYMENT_STATUS.PAID ? await refundAmountForOrder(conn, o.orderId) : null;
    const lines = await query(
      `SELECT ri.quantity, oi.editionId, oi.unitPrice, oi.quantity AS orderQty, oi.discountAllocated
         FROM ReturnItem ri JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId WHERE ri.returnId = ? ORDER BY oi.editionId`,
      [returnId],
      conn,
    );
    const shipBack = customerFault || (await hasPickup(conn, o.orderId)) ? 0 : shipBackReimbursement(shipBackFee, await getInt('RETURN_SHIP_BACK_REFUND_MAX'));
    if (exchange) {
      await moveToPendingInspection(conn, o.orderId, actor, 'Khách gửi sách đổi, chờ kiểm', lines);
      if (shipBack > 0) await createRefund(conn, { order: o, source: 'RETURN_SHIPBACK', amount: shipBack, returnId });
      const ex = await createExchangeOrder(conn, o, returnId, lines);
      await query(
        `UPDATE ReturnRequest SET status = 'COMPLETED', resolution = 'EXCHANGE', inspectionNote = COALESCE(?, inspectionNote) WHERE returnId = ?`,
        [note ?? null, returnId],
        conn,
      );
      await notifyOrder(conn, o, 'EXCHANGE_SENT', { exchangeCode: ex.orderCode });
      await audit(conn, {
        actorId: actor.accountId,
        action: 'RETURN_EXCHANGE',
        entityType: 'RETURN',
        entityId: returnId,
        newValue: { exchangeOrderId: ex.orderId, shipBack },
      });
      return {
        returnId,
        status: 'COMPLETED',
        resolution: 'EXCHANGE',
        refundAmount: 0,
        shipBackRefund: shipBack,
        partial: false,
        exchangeOrderId: ex.orderId,
        exchangeOrderCode: ex.orderCode,
      };
    }
    const [{ total }] = await query('SELECT COALESCE(SUM(quantity), 0) AS total FROM OrderItem WHERE orderId = ?', [o.orderId], conn);
    const returnedQty = lines.reduce((n, l) => n + l.quantity, 0);
    const partial = returnedQty < Number(total);
    const goods = partialRefundAmount(lines);
    const amount = customerFault
      ? goods
      : partial
        ? goods + shippingRefund({ shippingFee: o.shippingFee, returnedQty, totalQty: Number(total) })
        : (txn?.amount ?? o.totalAmount);
    await moveToPendingInspection(conn, o.orderId, actor, 'Khách trả hàng (đổi trả), chờ kiểm', partial ? lines : undefined);
    await createRefund(conn, { order: o, transactionId: txn?.transactionId ?? null, source: 'RETURN', amount, returnId });
    if (shipBack > 0) await createRefund(conn, { order: o, source: 'RETURN_SHIPBACK', amount: shipBack, returnId });
    if (!partial) {
      await query(`UPDATE Orders SET orderStatus = 'RETURNED_TO_WAREHOUSE', paymentStatus = 'REFUND_PENDING' WHERE orderId = ?`, [o.orderId], conn);
      await releaseDiscountCode(conn, o.orderId);
    }
    await query(
      `UPDATE ReturnRequest SET status = 'COMPLETED', resolution = 'REFUND', inspectionNote = COALESCE(?, inspectionNote) WHERE returnId = ?`,
      [note ?? null, returnId],
      conn,
    );
    await notifyOrder(conn, o, 'RETURNED', { refund: true, partial });
    await audit(conn, { actorId: actor.accountId, action: 'RETURN_RECEIVED', entityType: 'RETURN', entityId: returnId, newValue: { amount, shipBack } });
    return { returnId, status: 'COMPLETED', resolution: 'REFUND', refundAmount: amount, shipBackRefund: shipBack, partial };
  });
  if (result.exchangeOrderId) scheduleShipment(result.exchangeOrderId);
  return result;
}

export async function expireReturns() {
  const due = await query(`SELECT returnId FROM ReturnRequest WHERE status = 'APPROVED' AND shipBackDueAt < NOW()`);
  const r = await query(`UPDATE ReturnRequest SET status = 'EXPIRED' WHERE status = 'APPROVED' AND shipBackDueAt < NOW()`);
  for (const d of due)
    await cancelPickup(d.returnId).catch((e) => logger.error({ err: e, scope: 'return-pickup', returnId: d.returnId }, 'không hủy được vận đơn'));
  return { expired: r.affectedRows };
}
