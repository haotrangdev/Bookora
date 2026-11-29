import { query } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { notifyOrder } from '../../lib/notify.js';
import { createRefund, refundAmountForOrder } from '../refund/index.js';
import { releaseDiscountCode } from '../discount/index.js';
import { PAYMENT_STATUS } from '../../constants.js';
import { raiseException } from '../../lib/exception.js';

const WHY = { LOST: 'GHN làm thất lạc hàng', DAMAGED: 'GHN làm hư hỏng hàng' };

export async function handleShipmentLoss(conn, order, status) {
  if (!['CONFIRMED', 'PACKING'].includes(order.orderStatus)) return;
  const paid = order.paymentStatus === PAYMENT_STATUS.PAID;
  await query(
    `UPDATE Orders SET orderStatus='CANCELLED', paymentStatus=?, cancelReason=? WHERE orderId=?`,
    [paid ? 'REFUND_PENDING' : order.paymentStatus, WHY[status], order.orderId],
    conn,
  );
  if (paid) {
    const txn = await refundAmountForOrder(conn, order.orderId);
    await createRefund(conn, { order, transactionId: txn?.transactionId ?? null, source: 'CANCEL', amount: txn?.amount ?? order.totalAmount });
  }
  await releaseDiscountCode(conn, order.orderId);
  await raiseException(conn, { type: 'GHN_LOST', refType: 'ORDER', refId: order.orderId, detail: `${WHY[status]} — cần yêu cầu GHN bồi thường` });
  await notifyOrder(conn, order, 'SHIPMENT_LOST', { refund: paid, reason: WHY[status] });
  await audit(conn, { actorId: null, action: `SHIPMENT_${status}`, entityType: 'ORDER', entityId: order.orderId, reason: WHY[status] });
}
