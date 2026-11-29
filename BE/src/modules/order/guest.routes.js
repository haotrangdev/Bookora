import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { validate } from '../../middleware/validate.js';
import { limiter } from '../../middleware/rateLimit.js';
import { json } from '../../utils/http.js';
import { badRequest } from '../../utils/errors.js';
import { CART_COOKIE } from '../cart/index.js';
import * as svc from './guest.service.js';
import { phone, email, idParam, zEnum, text } from '../../utils/schemas.js';
import { PAYMENT_METHOD, IDEMPOTENCY_KEY_RE, FULFILLMENT } from '../../constants.js';

const address = z.object({
  receiverName: text(100).optional(),
  phone: phone.optional(),
  detail: text(255),
  ghnProvinceId: z.number().int().positive(),
  ghnDistrictId: z.number().int().positive().optional(),
  ghnWardCode: text(20),
});
const needAddress = [(v) => v.fulfillment === FULFILLMENT.PICKUP || v.address, { message: 'Cần nhập địa chỉ giao hàng', path: ['address'] }];
const quoteShape = z.object({
  phone,
  email: email.optional(),
  name: text(100),
  address: address.optional(),
  discountCode: text(30).optional(),
  shipCode: text(30).optional(),
  fulfillment: z.enum(['SHIP', 'PICKUP']).optional(),
});
const quoteBody = quoteShape.refine(...needAddress);
const createBody = quoteShape
  .extend({
    paymentMethod: zEnum(PAYMENT_METHOD),
    expectedTotal: z.number().int().min(0),
    note: z.string().trim().max(500).optional(),
    turnstileToken: z.string().max(2048).optional(),
    phoneToken: z.string().max(300).optional(),
  })
  .refine(...needAddress);
const orderParam = idParam('orderId');
const tokenQuery = z.object({ token: z.string().min(1).max(200) });
const orderCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^DH[A-Z0-9]{8}$/, 'Mã đơn không hợp lệ');
const turnstileToken = z.string().max(2048).optional();
const otpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Mã OTP gồm 6 chữ số');
const otpBody = z.object({ orderCode, phone, turnstileToken });
const phoneOtpBody = z.object({ phone, turnstileToken });
const phoneVerifyBody = z.object({ phone, otp: otpCode });
const verifyBody = z.object({ orderCode, phone, otp: otpCode });

export const guestRouter = Router();

guestRouter.post(
  '/checkout/quote',
  validate(quoteBody),
  json((req) => svc.guestQuote(req.valid.body, { cartSid: req.cookies?.[CART_COOKIE] })),
);

guestRouter.post(
  '/orders',
  limiter(config.guestOrderRateLimit, 'Bạn đặt hàng quá nhiều lần, vui lòng thử lại sau', 3_600_000),
  validate(createBody),
  async (req, res) => {
    const key = req.get('idempotency-key');
    if (!key || !IDEMPOTENCY_KEY_RE.test(key))
      throw badRequest('Thiếu hoặc sai header Idempotency-Key (8–64 ký tự chữ, số, . _ -)', 'IDEMPOTENCY_KEY_REQUIRED');
    const { turnstileToken, phoneToken, ...body } = req.valid.body;
    const { order, created, guestToken } = await svc.guestCreateOrder(body, {
      cartSid: req.cookies?.[CART_COOKIE],
      ip: req.ip,
      idempotencyKey: key,
      turnstileToken,
      phoneToken,
    });
    if (created) res.clearCookie(CART_COOKIE);
    res.status(created ? 201 : 200).json({ ...order, replayed: !created, guestToken });
  },
);

const otpLimiter = limiter(config.guestOtpRateLimit, 'Bạn xin mã quá nhiều lần, vui lòng thử lại sau', 3_600_000);

guestRouter.post(
  '/phone/otp',
  otpLimiter,
  validate(phoneOtpBody),
  json((req) => svc.requestPhoneOtp(req.valid.body, { ip: req.ip, turnstileToken: req.valid.body.turnstileToken }), 202),
);
guestRouter.post(
  '/phone/verify',
  validate(phoneVerifyBody),
  json((req) => svc.verifyPhoneOtp(req.valid.body)),
);

guestRouter.post(
  '/orders/lookup/otp',
  otpLimiter,
  validate(otpBody),
  json((req) => svc.requestLookupOtp(req.valid.body, { ip: req.ip, turnstileToken: req.valid.body.turnstileToken }), 202),
);
guestRouter.post(
  '/orders/lookup/verify',
  validate(verifyBody),
  json((req) => svc.verifyLookupOtp(req.valid.body)),
);

guestRouter.get(
  '/orders/:orderId',
  validate(orderParam, 'params'),
  validate(tokenQuery, 'query'),
  json((req) => svc.getGuestOrder(req.valid.params.orderId, req.valid.query.token)),
);
guestRouter.get(
  '/orders/:orderId/payment',
  validate(orderParam, 'params'),
  validate(tokenQuery, 'query'),
  json((req) => svc.guestPaymentInfo(req.valid.params.orderId, req.valid.query.token)),
);
guestRouter.patch(
  '/orders/:orderId/address',
  validate(orderParam, 'params'),
  validate(tokenQuery, 'query'),
  validate(
    z
      .object({ receiverName: text(100).optional(), phone: phone.optional(), detail: text(255).optional() })
      .refine((v) => Object.keys(v).length > 0, 'Cần nhập ít nhất một trường cần sửa'),
  ),
  json((req) => svc.updateGuestAddress(req.valid.params.orderId, req.valid.query.token, req.valid.body)),
);
guestRouter.post(
  '/orders/:orderId/cancel',
  validate(orderParam, 'params'),
  validate(tokenQuery, 'query'),
  validate(z.object({ reason: z.string().trim().min(1).max(255).optional() })),
  json((req) => svc.cancelGuestOrder(req.valid.params.orderId, req.valid.query.token, req.valid.body.reason)),
);
