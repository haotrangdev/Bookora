import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { notifyOrder } from '../../lib/notify.js';
import { conflict, notFound } from '../../utils/errors.js';
import { recordMovement } from '../inventory/index.js';
import { MOVEMENT_TYPE, MOVEMENT_REF, FULFILLMENT, PAYMENT_METHOD } from '../../constants.js';

export async function issueStock(conn, order) {
  const items = await query(
    `SELECT oi.orderItemId, oi.editionId, oi.quantity, e.costPrice FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId WHERE oi.orderId = ? ORDER BY oi.editionId`,
    [order.orderId],
    conn,
  );
  for (const it of items) {
    await query('SELECT editionId FROM Inventory WHERE editionId = ? FOR UPDATE', [it.editionId], conn);
    await query(
      'UPDATE Inventory SET qtyOnHand = qtyOnHand - ?, qtyReserved = qtyReserved - ? WHERE editionId = ?',
      [it.quantity, it.quantity, it.editionId],
      conn,
    );
    const [{ qtyOnHand }] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [it.editionId], conn);
    await recordMovement(conn, {
      editionId: it.editionId,
      type: MOVEMENT_TYPE.SALE,
      quantity: -it.quantity,
      qtyAfter: qtyOnHand,
      refType: MOVEMENT_REF.ORDER,
      refId: order.orderId,
      reason: 'GHN lấy hàng',
    });
    await query('UPDATE OrderItem SET costPrice = ? WHERE orderItemId = ?', [it.costPrice, it.orderItemId], conn);
  }
}

export async function complete(conn, order) {
  if (!['CONFIRMED', 'PACKING'].includes(order.orderStatus)) return;
  const cod = order.paymentMethod === PAYMENT_METHOD.COD;
  await query(
    `UPDATE Orders SET orderStatus='COMPLETED', deliveredAt=NOW(), completedAt=NOW(), paymentStatus = ? WHERE orderId = ?`,
    [cod ? 'COD_COLLECTED' : order.paymentStatus, order.orderId],
    conn,
  );
  if (cod)
    await query(
      `INSERT IGNORE INTO PaymentTransaction (transactionId, orderId, provider, providerTxnId, amount, status) VALUES (?,?, 'COD', ?, ?, 'SUCCESS')`,
      [uuid(), order.orderId, order.orderId, order.totalAmount],
      conn,
    );
  await notifyOrder(conn, order, order.fulfillment === FULFILLMENT.PICKUP ? 'PICKED_UP' : 'COMPLETED');
}

export async function readyForPickup(actor, orderId) {
  return withTx(async (conn) => {
    const o = await lockPickupOrder(conn, orderId);
    await query(`UPDATE Orders SET orderStatus = 'PACKING', pickupReadyAt = COALESCE(pickupReadyAt, NOW()) WHERE orderId = ?`, [orderId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'READY_PICKUP', entityType: 'ORDER', entityId: orderId });
    await notifyOrder(conn, o, 'READY_PICKUP');
    return { orderId, orderCode: o.orderCode, orderStatus: 'PACKING' };
  });
}

export async function completePickup(actor, orderId) {
  return withTx(async (conn) => {
    const o = await lockPickupOrder(conn, orderId);
    await issueStock(conn, o);
    await complete(conn, o);
    await query(`UPDATE Orders SET shippingStatus = 'DELIVERED' WHERE orderId = ?`, [orderId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'PICKUP_HANDOVER', entityType: 'ORDER', entityId: orderId });
    return { orderId, orderCode: o.orderCode, orderStatus: 'COMPLETED' };
  });
}

async function lockPickupOrder(conn, orderId) {
  const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
  if (!o) throw notFound('Không tìm thấy đơn hàng');
  if (o.fulfillment !== FULFILLMENT.PICKUP) throw conflict('Đơn không phải nhận tại quầy', 'NOT_PICKUP_ORDER');
  if (!['CONFIRMED', 'PACKING'].includes(o.orderStatus)) throw conflict('Đơn chưa sẵn sàng để bàn giao', 'ORDER_NOT_PICKABLE', { orderStatus: o.orderStatus });
  return o;
}
