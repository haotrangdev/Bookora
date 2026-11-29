import { query, withTx } from '../../db.js';
import { createHmac } from 'node:crypto';
import { config } from '../../config.js';
import { safeEqual, uuid } from '../../utils/security.js';
import { bankTime } from '../../utils/date.js';
import { getInt, isOn } from '../../lib/params.js';
import { auditSystem } from '../../lib/audit.js';
import { sepayTransfer } from '../../lib/sepay.js';
import { notifyOrder } from '../../lib/notify.js';
import { logIntegration } from '../../lib/integrationLog.js';
import { AppError, conflict, notFound, unauthorized, unprocessable } from '../../utils/errors.js';
import { createRefund } from '../refund/index.js';
import { scheduleShipment } from '../shipment/index.js';
import { PAYMENT_STATUS, ORDER_STATUS, PAYMENT_METHOD } from '../../constants.js';
import { raiseException } from '../../lib/exception.js';

const ORDER_CODE = /DH[A-Z0-9]{8}/;

export async function paymentInfo(customerId, orderId) {
  const [o] = await query(
    'SELECT orderId, orderCode, orderStatus, paymentStatus, paymentMethod, totalAmount, paymentExpiresAt FROM Orders WHERE orderId = ? AND customerId = ?',
    [orderId, customerId],
  );
  if (!o) throw notFound('Không tìm thấy đơn hàng');
  if (o.paymentMethod !== PAYMENT_METHOD.SEPAY) throw conflict('Đơn hàng không thanh toán qua chuyển khoản', 'NOT_SEPAY_ORDER');
  if (o.orderStatus !== ORDER_STATUS.PENDING_PAYMENT)
    throw conflict('Đơn hàng không còn chờ thanh toán', 'ORDER_NOT_PENDING_PAYMENT', { orderStatus: o.orderStatus, paymentStatus: o.paymentStatus });
  return { orderCode: o.orderCode, ...sepayTransfer(o.totalAmount, o.orderCode), expiresAt: o.paymentExpiresAt };
}

function checkSepayHmac(req) {
  const ts = req.get('x-sepay-timestamp') ?? '';
  const sig = (req.get('x-sepay-signature') ?? '').replace(/^sha256=/, '');
  const expected = createHmac('sha256', config.sepay.webhookSecret)
    .update(`${ts}.${req.rawBody ?? ''}`)
    .digest('hex');
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300 || !safeEqual(sig, expected)) throw unauthorized('Chữ ký webhook không hợp lệ', 'INVALID_SIGNATURE');
}

function checkSepayKey(header = '') {
  const key = config.sepay.apiKey;
  if (!key) throw new AppError(503, 'SEPAY_NOT_CONFIGURED', 'Chưa cấu hình SEPAY_API_KEY');
  const m = /^Apikey\s+(.+)$/i.exec(header.trim());
  if (!m || !safeEqual(m[1], key)) throw unauthorized('API key không hợp lệ', 'INVALID_API_KEY');
}

function authenticateSepay(req) {
  const { apiKey, webhookSecret } = config.sepay;
  if (!apiKey && !webhookSecret) throw new AppError(503, 'SEPAY_NOT_CONFIGURED', 'Chưa cấu hình SEPAY_API_KEY hoặc SEPAY_WEBHOOK_SECRET');
  if (webhookSecret && req.get('x-sepay-signature')) return checkSepayHmac(req);
  if (apiKey && req.get('authorization')) return checkSepayKey(req.get('authorization'));
  throw unauthorized('Thiếu thông tin xác thực webhook', 'INVALID_API_KEY');
}

async function restoreLateOrder(conn, o, amount, at) {
  const hours = await getInt('ORDER_LATE_PAY_HOURS');
  const overdueOk = o.paymentExpiresAt && at.getTime() <= o.paymentExpiresAt.getTime() + hours * 3600_000;
  if (!(hours > 0) || !overdueOk || amount < o.totalAmount || o.discountCodeId || o.shipDiscountCodeId) return false;
  if (![ORDER_STATUS.PENDING_PAYMENT, ORDER_STATUS.EXPIRED].includes(o.orderStatus)) return false;
  if (o.stockRestoredAt) {
    const items = await query(`SELECT oi.editionId, oi.quantity FROM OrderItem oi WHERE oi.orderId = ? ORDER BY oi.editionId`, [o.orderId], conn);
    for (const it of items) {
      const [inv] = await query('SELECT qtyAvailable FROM Inventory WHERE editionId = ? FOR UPDATE', [it.editionId], conn);
      if (!inv || inv.qtyAvailable < it.quantity) return false;
    }
    for (const it of items) await query('UPDATE Inventory SET qtyReserved = qtyReserved + ? WHERE editionId = ?', [it.quantity, it.editionId], conn);
    await query('UPDATE Orders SET stockRestoredAt = NULL WHERE orderId = ?', [o.orderId], conn);
  }
  await query(`UPDATE Orders SET orderStatus = 'PENDING_PAYMENT', paymentStatus = 'UNPAID', cancelReason = NULL WHERE orderId = ?`, [o.orderId], conn);
  await auditSystem(conn, {
    rule: 'ORDER_LATE_PAY_RESTORE',
    action: 'ORDER_RESTORED',
    entityType: 'ORDER',
    entityId: o.orderId,
    newValue: { amount, paidAt: at },
  });
  return true;
}

async function markOrderPaid(conn, o, amount, transactionId) {
  await query(`UPDATE Orders SET orderStatus='CONFIRMED', paymentStatus='PAID', confirmedAt=NOW() WHERE orderId=?`, [o.orderId], conn);
  if (amount > o.totalAmount) await createRefund(conn, { order: o, transactionId, source: 'OVERPAID', amount: amount - o.totalAmount });
  await notifyOrder(conn, o, 'PAID');
  return { result: 'PAID', orderId: o.orderId };
}

export async function assignTxnToOrder(conn, txn, orderId) {
  const [o] = await query(`SELECT * FROM Orders WHERE orderId = ? AND paymentMethod = 'SEPAY' FOR UPDATE`, [orderId], conn);
  if (!o || o.orderStatus !== ORDER_STATUS.PENDING_PAYMENT) throw conflict('Đơn hàng không còn chờ thanh toán', 'ORDER_NOT_PENDING_PAYMENT');
  if (Number(txn.amount) !== o.totalAmount) throw unprocessable('Số tiền giao dịch không khớp đơn hàng', 'AMOUNT_MISMATCH');
  await query('UPDATE PaymentTransaction SET orderId = ? WHERE transactionId = ?', [o.orderId, txn.transactionId], conn);
  return markOrderPaid(conn, o, Number(txn.amount), txn.transactionId);
}

export async function findPaymentCandidates({ amount, at, windowHours = 24 }, conn) {
  const from = new Date(at.getTime() - windowHours * 3600_000);
  const args = [amount, from, at];
  return query(
    `SELECT 'ORDER' AS type, orderId AS refId, orderCode AS code, totalAmount AS amount, createdAt, paymentExpiresAt
       FROM Orders WHERE paymentMethod = 'SEPAY' AND orderStatus = 'PENDING_PAYMENT' AND totalAmount = ? AND createdAt BETWEEN ? AND ? ORDER BY createdAt`,
    args,
    conn,
  );
}

async function autoAssignUnknown(conn, { transactionId, exceptionId, amount, at, content, providerTxnId, payload }) {
  if (!(await isOn('PAYMENT_AUTOASSIGN'))) return null;
  const [windowHours, maxAmount] = await Promise.all([getInt('AUTOASSIGN_WINDOW_HOURS'), getInt('AUTOASSIGN_MAX_AMOUNT')]);
  if (amount > maxAmount) return null;
  const candidates = await findPaymentCandidates({ amount, at, windowHours }, conn);
  if (candidates.length !== 1) return null;
  const [c] = candidates;
  const txn = { transactionId, providerTxnId, amount, transferContent: content.slice(0, 255), bankTxnAt: at, rawPayload: payload };
  const r = await assignTxnToOrder(conn, txn, c.refId);
  await query(
    `UPDATE ExceptionItem SET status = 'AUTO_RESOLVED', resolution = ?, resolvedAt = NOW() WHERE exceptionId = ?`,
    [`Tự gán cho đơn ${c.code}`, exceptionId],
    conn,
  );
  await auditSystem(conn, {
    rule: 'PAYMENT_AUTOASSIGN',
    params: { windowHours, maxAmount },
    action: 'EXCEPTION_AUTOASSIGN',
    entityType: 'EXCEPTION',
    entityId: exceptionId,
    newValue: { type: c.type, refId: c.refId, transactionId, amount },
  });
  return r;
}

export async function handleSepayWebhook(p) {
  if (p?.id == null || p.transferAmount == null) throw new AppError(400, 'BAD_PAYLOAD', 'Payload không hợp lệ');
  if (p.transferType && p.transferType !== 'in') return { ignored: true };
  const amount = Math.round(Number(p.transferAmount));
  if (!(amount > 0)) throw new AppError(400, 'BAD_PAYLOAD', 'Số tiền không hợp lệ');
  const providerTxnId = String(p.id);
  const content = String(p.content ?? p.description ?? '');
  const at = bankTime(p.transactionDate);
  const code = `${p.code ?? ''} ${content}`.toUpperCase().match(ORDER_CODE)?.[0];
  const grace = await getInt('SEPAY_GRACE_MINUTES');

  try {
    const out = await withTx(async (conn) => {
      let o = null;
      if (code) [o] = await query(`SELECT * FROM Orders WHERE orderCode = ? AND paymentMethod = 'SEPAY' FOR UPDATE`, [code], conn);
      const transactionId = uuid();
      const insert = (status) =>
        query(
          `INSERT INTO PaymentTransaction (transactionId, orderId, provider, providerTxnId, amount, status, transferContent, bankTxnAt, rawPayload) VALUES (?,?,?,?,?,?,?,?,?)`,
          [transactionId, o?.orderId ?? null, 'SEPAY', providerTxnId, amount, status, content.slice(0, 255), at, JSON.stringify(p)],
          conn,
        );

      if (!o) {
        await insert('SUCCESS');
        const exceptionId = await raiseException(conn, {
          type: 'UNKNOWN_SEPAY_TXN',
          refType: 'PAYMENT',
          refId: transactionId,
          detail: `Không xác định được đơn: ${content}`,
        });
        const assigned = await autoAssignUnknown(conn, { transactionId, exceptionId, amount, at, content, providerTxnId, payload: p });
        return assigned ? { ...assigned, autoAssigned: true } : { result: 'UNKNOWN' };
      }

      const refundWhole = async (source, reason) => {
        await insert('REFUND_PENDING');
        await createRefund(conn, { order: o, transactionId, source, amount });
        await notifyOrder(conn, o, 'REFUND_LATE', { amount, reason, dedupe: providerTxnId });
        return { result: source, orderId: o.orderId };
      };

      if (o.paymentStatus === PAYMENT_STATUS.PAID || o.paymentStatus === PAYMENT_STATUS.REFUND_PENDING || o.paymentStatus === PAYMENT_STATUS.REFUNDED)
        return refundWhole('DUPLICATE', 'đơn đã được thanh toán');
      const inTime = o.orderStatus === ORDER_STATUS.PENDING_PAYMENT && o.paymentExpiresAt && at.getTime() <= o.paymentExpiresAt.getTime() + grace * 60_000;
      if (!inTime && !(await restoreLateOrder(conn, o, amount, at))) return refundWhole('LATE_PAYMENT', 'đơn đã hết hạn hoặc đã hủy');
      if (amount < o.totalAmount) return refundWhole('UNDERPAID', 'số tiền chuyển chưa đủ');

      await insert('SUCCESS');
      return markOrderPaid(conn, o, amount, transactionId);
    });
    if (out.result === 'PAID' && out.orderId) scheduleShipment(out.orderId);
    return out;
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY' && /uq_pt_provider_txn/.test(e.message)) return { result: 'DUPLICATE_WEBHOOK' };
    throw e;
  }
}

export async function sepayWebhook(req) {
  const payload = req.body;
  const rec = { provider: 'SEPAY', direction: 'IN', endpoint: 'POST /api/webhooks/sepay', request: JSON.stringify(payload), referenceId: undefined };
  try {
    authenticateSepay(req);
    const r = await handleSepayWebhook(payload);
    await logIntegration({ ...rec, response: JSON.stringify(r), status: 200, success: true });
    return r;
  } catch (e) {
    await logIntegration({ ...rec, response: e.message, status: e.status ?? 500, success: false });
    throw e;
  }
}
