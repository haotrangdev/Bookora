import { query } from '../../db.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { pushToCustomer } from '../../lib/inbox.js';
import { guestClaimUrl } from '../auth/index.js';
import { vnd, formatDateTime } from '../../utils/format.js';
import { ORDER_STATUS } from '../../constants.js';

async function customerContact(conn, customerId) {
  const [r] = await query(
    'SELECT COALESCE(c.contactEmail, a.email) AS email, c.fullName FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.customerId = ?',
    [customerId],
    conn,
  );
  return r;
}

export async function sendOrderCreatedEmail(
  conn,
  { orderId, orderCode, customerId, address: a, subtotal, discountAmount, shippingFee, totalAmount, online, pickup, paymentExpiresAt, lookupUrl },
) {
  const who = await customerContact(conn, customerId);
  const claimUrl = lookupUrl ? await guestClaimUrl(conn, customerId) : null;
  await enqueueEmail(conn, {
    dedupeKey: `order-created:${orderId}`,
    to: who.email,
    subject: `Xác nhận đơn hàng ${orderCode}`,
    body: [
      `Xin chào ${who.fullName},`,
      '',
      `Cảm ơn bạn đã đặt hàng. Mã đơn: ${orderCode}`,
      `Tiền hàng: ${vnd(subtotal)}`,
      ...(discountAmount ? [`Giảm giá: -${vnd(discountAmount)}`] : []),
      ...(pickup ? [] : [`Phí vận chuyển: ${vnd(shippingFee)}`]),
      `Tổng thanh toán: ${vnd(totalAmount)}`,
      '',
      pickup
        ? 'Nhận hàng tại quầy: chúng tôi sẽ báo khi đơn sẵn sàng, vui lòng mang theo mã đơn.'
        : `Giao tới: ${a.receiverName}, ${a.phone}, ${a.detail}, ${a.ward}${a.district ? `, ${a.district}` : ''}, ${a.province}`,
      '',
      online
        ? `Vui lòng thanh toán trước ${formatDateTime(paymentExpiresAt)} (chuyển khoản); quá hạn đơn sẽ tự hủy.`
        : `Bạn thanh toán ${vnd(totalAmount)} khi nhận hàng${pickup ? ' tại quầy' : ''}.`,
      ...(lookupUrl ? ['', `Xem, thanh toán hoặc hủy đơn (không cần đăng nhập): ${lookupUrl}`] : []),
      ...(claimUrl ? ['', `Tạo mật khẩu để lưu đơn vào tài khoản (không bắt buộc): ${claimUrl}`] : []),
    ].join('\n'),
  });
  await pushToCustomer(conn, customerId, {
    type: 'ORDER_CREATED',
    title: `Đã đặt đơn ${orderCode}`,
    body: online ? `Vui lòng thanh toán ${vnd(totalAmount)} trước ${formatDateTime(paymentExpiresAt)}.` : `Tổng thanh toán ${vnd(totalAmount)}.`,
    refType: 'ORDER',
    refId: orderId,
    dedupeKey: `order-created:${orderId}`,
  });
}

export async function sendOrderClosedEmail(conn, { order, status, reason, refund }) {
  const who = await customerContact(conn, order.customerId);
  await enqueueEmail(conn, {
    dedupeKey: `order-${status === ORDER_STATUS.EXPIRED ? 'expired' : 'cancelled'}:${order.orderId}`,
    to: who.email,
    subject: status === ORDER_STATUS.EXPIRED ? `Đơn hàng ${order.orderCode} đã hết hạn thanh toán` : `Đơn hàng ${order.orderCode} đã được hủy`,
    body: [
      `Xin chào ${who.fullName},`,
      '',
      status === ORDER_STATUS.EXPIRED
        ? `Đơn hàng ${order.orderCode} đã bị hủy vì quá hạn thanh toán. Hàng đã được giữ cho đơn được trả lại kho.`
        : `Đơn hàng ${order.orderCode} đã được hủy${reason ? `. Lý do: ${reason}` : ''}.`,
      ...(refund ? ['', 'Chúng tôi sẽ hoàn lại số tiền bạn đã thanh toán và thông báo khi có cập nhật.'] : []),
    ].join('\n'),
  });
  const expired = status === ORDER_STATUS.EXPIRED;
  await pushToCustomer(conn, order.customerId, {
    type: expired ? 'ORDER_EXPIRED' : 'ORDER_CANCELLED',
    title: expired ? `Đơn ${order.orderCode} đã hết hạn thanh toán` : `Đơn ${order.orderCode} đã được hủy`,
    body: expired ? 'Bạn có thể thanh toán lại hoặc đổi sang thanh toán khi nhận hàng trong thời gian cho phép.' : (reason ?? 'Đơn hàng đã được hủy.'),
    refType: 'ORDER',
    refId: order.orderId,
    dedupeKey: `order-${expired ? 'expired' : 'cancelled'}:${order.orderId}`,
  });
}
