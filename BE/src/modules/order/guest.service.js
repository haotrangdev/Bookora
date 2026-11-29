import { createHmac, randomInt } from 'node:crypto';
import { query } from '../../db.js';
import { config } from '../../config.js';
import { getInt } from '../../lib/params.js';
import { auditSystem } from '../../lib/audit.js';
import { logIntegration } from '../../lib/integrationLog.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { sendSms } from '../../lib/sms.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { safeEqual, uuid } from '../../utils/security.js';
import { AppError, badRequest, notFound, tooMany, unprocessable } from '../../utils/errors.js';
import { toE164VN } from '../../utils/text.js';
import { PAYMENT_METHOD, FULFILLMENT } from '../../constants.js';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../utils/date.js';
import { findOrCreateGuest } from '../auth/index.js';
import { paymentInfo } from '../payment/index.js';
import { buildQuote } from './quote.service.js';
import { createOrder, cancelOrder, updateShippingAddress } from './order.service.js';
import { getOrder } from './order.query.js';
import { signGuestToken, verifyGuestToken } from './guest.token.js';
import { logger } from '../../lib/logger.js';

const NOT_FOUND_MSG = 'Không tìm thấy đơn hàng hoặc liên kết đã hết hạn';
const LOOKUP_FAILED_MSG = 'Thông tin tra cứu không đúng hoặc mã đã hết hạn';

async function assertEnabled() {
  if (!(await getInt('GUEST_ORDER_ENABLED'))) throw new AppError(503, 'GUEST_ORDER_DISABLED', 'Tạm ngưng đặt hàng không cần tài khoản, vui lòng đăng nhập');
}

async function block(code, message, { reason, ip, phone, endpoint, customerId = null }) {
  await logIntegration({
    provider: 'GUEST',
    direction: 'IN',
    endpoint,
    request: JSON.stringify({ reason, ip, phone }),
    status: 429,
    success: false,
    referenceId: customerId,
  });
  await auditSystem(undefined, {
    rule: 'GUEST_ABUSE',
    action: 'GUEST_BLOCKED',
    entityType: 'GUEST',
    entityId: customerId,
    reason,
    newValue: { ip, phone, endpoint },
  });
  throw tooMany(message, code);
}

async function checkPhoneDaily(customerId, { phone, ip, idempotencyKey }) {
  const limit = await getInt('GUEST_ORDER_PER_DAY_PHONE');
  if (!limit) return;
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM Orders WHERE customerId = ? AND createdAt >= ? AND (idempotencyKey IS NULL OR idempotencyKey <> ?)`, [
    customerId,
    new Date(Date.now() - DAY_MS),
    idempotencyKey,
  ]);
  if (n >= limit)
    await block('GUEST_PHONE_LIMIT', 'Số điện thoại này đã đặt quá nhiều đơn hôm nay, vui lòng thử lại sau', {
      reason: `SĐT vượt ${limit} đơn/24 giờ`,
      ip,
      phone,
      endpoint: 'POST /api/guest/orders',
      customerId,
    });
}

async function checkOpenOrders(customerId, { phone, ip, idempotencyKey }) {
  const max = await getInt('GUEST_OPEN_ORDERS_MAX');
  if (!max) return;
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM Orders WHERE customerId = ? AND orderStatus IN ('PENDING_PAYMENT','CONFIRMED','PACKING') AND (idempotencyKey IS NULL OR idempotencyKey <> ?)`,
    [customerId, idempotencyKey],
  );
  if (n >= max)
    await block('GUEST_OPEN_LIMIT', 'Bạn đang có đơn chưa hoàn tất, vui lòng chờ hoàn tất hoặc hủy bớt rồi đặt tiếp', {
      reason: `SĐT còn ${n} đơn chưa hoàn tất (tối đa ${max})`,
      ip,
      phone,
      endpoint: 'POST /api/guest/orders',
      customerId,
    });
}

async function assertPhoneVerified(e164, phoneToken) {
  if (!(await getInt('GUEST_PHONE_OTP_REQUIRED'))) return;
  if (!verifyGuestToken(`phone:${e164}`, phoneToken))
    throw new AppError(403, 'PHONE_NOT_VERIFIED', 'Vui lòng xác nhận số điện thoại bằng mã OTP trước khi đặt hàng');
}

const deliveryAddress = ({ phone, name, address, fulfillment }) =>
  fulfillment === FULFILLMENT.PICKUP
    ? null
    : {
        addressId: null,
        receiverName: address.receiverName ?? name,
        phone: address.phone ?? phone,
        detail: address.detail,
        ghnProvinceId: address.ghnProvinceId,
        ghnDistrictId: address.ghnDistrictId ?? null,
        ghnWardCode: address.ghnWardCode,
      };

const cartOwner = (cartSid) => {
  if (!cartSid) throw unprocessable('Giỏ hàng trống', 'CART_EMPTY');
  return { sessionId: cartSid };
};

export async function guestQuote(d, { cartSid }) {
  await assertEnabled();
  const owner = cartOwner(cartSid);
  const { customerId } = await findOrCreateGuest({ phone: d.phone, email: d.email, name: d.name });
  return buildQuote(
    customerId,
    { discountCode: d.discountCode, shipCode: d.shipCode, fulfillment: d.fulfillment, kind: d.kind },
    { owner, address: deliveryAddress(d), guest: true },
  );
}

export async function guestCreateOrder(d, { cartSid, ip, idempotencyKey, turnstileToken, phoneToken }) {
  await assertEnabled();
  await verifyTurnstile(turnstileToken, ip);
  const e164 = toE164VN(d.phone);
  await assertPhoneVerified(e164, phoneToken);
  if (d.paymentMethod === PAYMENT_METHOD.COD && d.address?.phone && toE164VN(d.address.phone) !== e164)
    throw unprocessable('Đơn thanh toán khi nhận hàng phải nhận bằng số điện thoại đã xác nhận', 'COD_RECEIVER_MISMATCH');
  const owner = cartOwner(cartSid);
  const { customerId, phone } = await findOrCreateGuest({ phone: d.phone, email: d.email, name: d.name });
  await checkPhoneDaily(customerId, { phone, ip, idempotencyKey });
  await checkOpenOrders(customerId, { phone, ip, idempotencyKey });
  const ttl = (await getInt('GUEST_ORDER_TOKEN_DAYS')) * DAY_MS;
  const { order, created } = await createOrder(
    customerId,
    {
      discountCode: d.discountCode,
      shipCode: d.shipCode,
      fulfillment: d.fulfillment,
      kind: d.kind,
      paymentMethod: d.paymentMethod,
      expectedTotal: d.expectedTotal,
      note: d.note,
      idempotencyKey,
    },
    {
      owner,
      address: deliveryAddress(d),
      guest: true,
      lookupUrl: (orderId) => `${config.appUrl}/guest/orders/${orderId}?token=${signGuestToken(orderId, ttl)}`,
    },
  );
  return { order, created, guestToken: signGuestToken(order.orderId, ttl) };
}

async function ownerOf(orderId, token) {
  if (!verifyGuestToken(orderId, token)) throw notFound(NOT_FOUND_MSG, 'GUEST_ORDER_NOT_FOUND');
  const [o] = await query('SELECT customerId FROM Orders WHERE orderId = ?', [orderId]);
  if (!o) throw notFound(NOT_FOUND_MSG, 'GUEST_ORDER_NOT_FOUND');
  return o.customerId;
}

export const getGuestOrder = async (orderId, token) => getOrder(orderId, { customerId: await ownerOf(orderId, token) });
export const guestPaymentInfo = async (orderId, token) => paymentInfo(await ownerOf(orderId, token), orderId);
export const updateGuestAddress = async (orderId, token, patch) => updateShippingAddress(orderId, { customerId: await ownerOf(orderId, token) }, patch);
export const cancelGuestOrder = async (orderId, token, reason) => cancelOrder(orderId, { customerId: await ownerOf(orderId, token) }, reason);

const otpHash = (otpId, otp) => createHmac('sha256', `guest-otp:${config.jwtSecret}`).update(`${otpId}.${otp}`).digest('hex');

async function issueOtp({ phone, orderCode, orderId = null, ip, endpoint }) {
  const perHour = await getInt('GUEST_OTP_PER_HOUR');
  if (perHour) {
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM GuestOtp WHERE phone = ? AND createdAt >= ?', [phone, new Date(Date.now() - HOUR_MS)]);
    if (n >= perHour)
      await block('GUEST_OTP_LIMIT', 'Bạn xin mã quá nhiều lần, vui lòng thử lại sau', { reason: `SĐT vượt ${perHour} OTP/giờ`, ip, phone, endpoint });
  }
  const otpId = uuid();
  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const minutes = await getInt('GUEST_OTP_MINUTES');
  await query('UPDATE GuestOtp SET usedAt = NOW() WHERE phone = ? AND orderCode = ? AND usedAt IS NULL', [phone, orderCode]);
  await query('INSERT INTO GuestOtp (otpId, phone, orderCode, orderId, codeHash, expiresAt) VALUES (?,?,?,?,?,?)', [
    otpId,
    phone,
    orderCode,
    orderId,
    otpHash(otpId, otp),
    new Date(Date.now() + minutes * MINUTE_MS),
  ]);
  return { otpId, otp, minutes };
}

async function consumeOtp({ phone, orderCode, otp, requireOrder = false }, fail) {
  const [row] = await query(
    'SELECT * FROM GuestOtp WHERE phone = ? AND orderCode = ? AND usedAt IS NULL AND expiresAt > NOW() ORDER BY createdAt DESC LIMIT 1',
    [phone, orderCode],
  );
  if (!row) throw fail();
  const max = await getInt('GUEST_OTP_MAX_ATTEMPTS');
  const hit = await query('UPDATE GuestOtp SET attempts = attempts + 1 WHERE otpId = ? AND usedAt IS NULL AND attempts < ?', [row.otpId, max]);
  if (hit.affectedRows !== 1) throw fail();
  if ((requireOrder && !row.orderId) || !safeEqual(otpHash(row.otpId, otp), row.codeHash)) throw fail();
  const used = await query('UPDATE GuestOtp SET usedAt = NOW() WHERE otpId = ? AND usedAt IS NULL', [row.otpId]);
  if (used.affectedRows !== 1) throw fail();
  return row;
}

const PHONE_OTP = 'CHECKOUT';
const PHONE_TOKEN_MS = 30 * MINUTE_MS;
const phoneFail = () => badRequest('Mã xác nhận không đúng hoặc đã hết hạn', 'PHONE_OTP_FAILED');

export async function requestPhoneOtp({ phone }, { ip, turnstileToken }) {
  await assertEnabled();
  await verifyTurnstile(turnstileToken, ip);
  const e164 = toE164VN(phone);
  const { otp, minutes } = await issueOtp({ phone: e164, orderCode: PHONE_OTP, ip, endpoint: 'POST /api/guest/phone/otp' });
  await sendSms(e164, `Mã xác nhận đặt hàng: ${otp} (hết hạn sau ${minutes} phút, không chia sẻ cho ai)`);
  return { sent: true };
}

export async function verifyPhoneOtp({ phone, otp }) {
  await assertEnabled();
  const e164 = toE164VN(phone);
  await consumeOtp({ phone: e164, orderCode: PHONE_OTP, otp }, phoneFail);
  return { phoneToken: signGuestToken(`phone:${e164}`, PHONE_TOKEN_MS), expiresAt: new Date(Date.now() + PHONE_TOKEN_MS) };
}

export async function requestLookupOtp({ orderCode, phone }, { ip, turnstileToken }) {
  await assertEnabled();
  await verifyTurnstile(turnstileToken, ip);
  const e164 = toE164VN(phone);
  const [o] = await query(
    `SELECT o.orderId, o.shippingAddressSnapshot AS snapshot, c.phone, c.contactEmail
       FROM Orders o JOIN Customer c ON c.customerId = o.customerId JOIN Account a ON a.accountId = c.accountId
      WHERE o.orderCode = ? AND a.status = 'GUEST'`,
    [orderCode],
  );
  const matched = o && (o.phone === e164 || toE164VN(o.snapshot?.phone) === e164);
  const { otpId, otp, minutes } = await issueOtp({
    phone: e164,
    orderCode,
    orderId: matched ? o.orderId : null,
    ip,
    endpoint: 'POST /api/guest/orders/lookup/otp',
  });
  if (matched) {
    const text = `Mã tra cứu đơn ${orderCode}: ${otp} (hết hạn sau ${minutes} phút, không chia sẻ cho ai)`;
    await sendSms(e164, text).catch((e) => logger.error({ err: e, scope: 'sms' }, 'sms'));
    await enqueueEmail(undefined, { dedupeKey: `guest-otp:${otpId}`, to: o.contactEmail, subject: `Mã tra cứu đơn ${orderCode}`, body: text });
  }
  return { sent: true };
}

export async function verifyLookupOtp({ orderCode, phone, otp }) {
  await assertEnabled();
  const row = await consumeOtp({ phone: toE164VN(phone), orderCode, otp, requireOrder: true }, () => badRequest(LOOKUP_FAILED_MSG, 'GUEST_LOOKUP_FAILED'));
  const ttl = (await getInt('GUEST_LOOKUP_TOKEN_MINUTES')) * MINUTE_MS;
  return { orderId: row.orderId, token: signGuestToken(row.orderId, ttl), expiresAt: new Date(Date.now() + ttl) };
}
