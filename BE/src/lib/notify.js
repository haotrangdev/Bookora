import { query } from '../db.js';
import { enqueueEmail } from './mailer.js';
import { pushToCustomer } from './inbox.js';
import { vnd, formatDateTime } from '../utils/format.js';

const TEMPLATES = {
  PAID: (o) => ['Thanh toán thành công', `Chúng tôi đã nhận ${vnd(o.totalAmount)} cho đơn ${o.orderCode}. Đơn hàng đã được xác nhận và đang chuẩn bị.`],
  PACKING: (o) => ['Đơn hàng đang được đóng gói', `Đơn ${o.orderCode} đang được đóng gói.`],
  DELIVERING: (o) => ['Đơn hàng đang được giao', `Đơn ${o.orderCode} đã bàn giao cho đơn vị vận chuyển và đang trên đường giao tới bạn.`],
  COMPLETED: (o) => ['Giao hàng thành công', `Đơn ${o.orderCode} đã được giao thành công. Cảm ơn bạn đã mua hàng.`],
  PICKED_UP: (o) => ['Đã nhận hàng tại quầy', `Đơn ${o.orderCode} đã được bàn giao tại quầy. Cảm ơn bạn đã mua hàng.`],
  READY_PICKUP: (o) => ['Đơn hàng sẵn sàng tại quầy', `Đơn ${o.orderCode} đã sẵn sàng, bạn có thể đến quầy nhận hàng và đọc mã đơn cho nhân viên.`],
  DELIVERY_FAILED: (o) => [
    'Giao hàng không thành công',
    `Đơn ${o.orderCode} giao chưa thành công. Đơn vị vận chuyển sẽ liên hệ giao lại hoặc hoàn hàng về kho.`,
  ],
  RETURNING: (o) => ['Đơn hàng đang hoàn về', `Đơn ${o.orderCode} đang được hoàn về cửa hàng.`],
  RETURNED: (o, x) => [
    'Đơn hàng đã hoàn về kho',
    `${x?.partial ? `Chúng tôi đã nhận lại số sách bạn trả trong đơn ${o.orderCode}.` : `Đơn ${o.orderCode} đã hoàn về kho.`}${x?.refund ? ' Chúng tôi sẽ hoàn lại tiền cho bạn và thông báo khi có cập nhật.' : ''}`,
  ],
  SHIPMENT_LOST: (o, x) => [
    'Đơn hàng không thể giao',
    `Rất tiếc, đơn ${o.orderCode} gặp sự cố trong quá trình vận chuyển (${x.reason}) và đã bị hủy.${x.refund ? ' Chúng tôi sẽ hoàn lại toàn bộ số tiền bạn đã thanh toán.' : ' Bạn không bị thu tiền cho đơn này.'}`,
  ],
  RETURN_APPROVED: (o, x) => [
    'Yêu cầu đổi trả được chấp nhận',
    `Yêu cầu đổi trả đơn ${o.orderCode} đã được duyệt. Vui lòng gửi sách về cửa hàng trước ${formatDateTime(x.dueAt)}; chúng tôi sẽ ${x.exchange ? 'gửi lại cuốn đúng' : 'hoàn tiền'} khi nhận được hàng.`,
  ],
  EXCHANGE_SENT: (o, x) => [
    'Đã nhận sách, đang gửi cuốn mới',
    `Chúng tôi đã nhận sách bạn gửi về cho đơn ${o.orderCode}. Cuốn thay thế sẽ được gửi theo đơn ${x.exchangeCode}, bạn không phải trả thêm phí.`,
  ],
  RETURN_REJECTED: (o, x) => ['Yêu cầu đổi trả bị từ chối', `Yêu cầu đổi trả đơn ${o.orderCode} không được chấp nhận. Lý do: ${x.note}.`],
  REFUNDED: (o, x) => ['Đã hoàn tiền', `Chúng tôi đã hoàn ${vnd(x.amount)} cho đơn ${o.orderCode}${x.bankTxnRef ? ` (mã giao dịch ${x.bankTxnRef})` : ''}.`],
  REFUND_LATE: (o, x) => [
    'Giao dịch thanh toán cần hoàn tiền',
    `Khoản ${vnd(x.amount)} bạn chuyển cho đơn ${o.orderCode} không thể áp dụng cho đơn (${x.reason}). Chúng tôi sẽ hoàn lại tiền.`,
  ],
};

export async function notifyOrder(conn, order, event, extra) {
  const [row] = await query(
    'SELECT COALESCE(c.contactEmail, a.email) AS email, c.fullName FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.customerId = ?',
    [order.customerId],
    conn,
  );
  if (!row) return;
  const [subject, text] = TEMPLATES[event](order, extra);
  const dedupeKey = `order-${event}:${order.orderId}${extra?.dedupe ? `:${extra.dedupe}` : ''}`;
  await enqueueEmail(conn, { dedupeKey, to: row.email, subject: `${subject} - ${order.orderCode}`, body: `Xin chào ${row.fullName},\n\n${text}` });
  await pushToCustomer(conn, order.customerId, { type: `ORDER_${event}`, title: subject, body: text, refType: 'ORDER', refId: order.orderId, dedupeKey });
}
