import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { CART_COOKIE } from '../cart/index.js';
import * as auth from './auth.service.js';
import { deleteMe, exportMyData } from './auth.privacy.js';
import * as sessions from './auth.session.js';
import { getConsents, setMarketingConsent, unsubscribe } from './auth.consent.js';
import { googleLogin } from './auth.google.js';
import { setupTotp, enableTotp, disableTotp } from './auth.totp.js';
import { facebookLogin, linkFacebook } from './auth.facebook.js';
import { email, phone, idParam } from '../../utils/schemas.js';
import { config } from '../../config.js';
import { isOn } from '../../lib/params.js';
import { limiter } from '../../middleware/rateLimit.js';

const otp = z.string().regex(/^\d{6}$/, 'Mã gồm 6 chữ số');

const password = z
  .string()
  .min(8, 'Mật khẩu tối thiểu 8 ký tự')
  .refine((s) => Buffer.byteLength(s) <= 72, 'Mật khẩu tối đa 72 byte (tiếng Việt có dấu tính nhiều byte)')
  .regex(/[A-Za-z]/, 'Mật khẩu cần có chữ cái')
  .regex(/\d/, 'Mật khẩu cần có chữ số');

const marketing = z.boolean().optional();
const registerBody = z.object({
  email,
  password,
  fullName: z.string().trim().min(1).max(100),
  phone: phone.optional(),
  marketingEmail: marketing,
  acceptTerms: z.literal(true, { error: 'Bạn cần đồng ý điều khoản và chính sách dữ liệu cá nhân' }),
});
const tokenBody = z.object({ token: z.string().length(64) });

const creds = z.object({ password: z.string().max(200).optional(), idToken: z.string().max(4096).optional(), accessToken: z.string().max(4096).optional() });
const strict = limiter(config.authRateLimit);

export const authRouter = Router();
authRouter.use(limiter(config.authRateLimit * 10));

authRouter.post('/register', strict, validate(registerBody), async (req, res) => {
  const { acceptTerms, marketingEmail, ...data } = req.valid.body;
  await auth.register(data, { marketingEmail, ip: req.ip });
  res.status(201).json({ message: 'Đăng ký thành công. Vui lòng kiểm tra email để xác thực tài khoản.' });
});

authRouter.post('/verify-email', strict, validate(tokenBody), async (req, res) => {
  await auth.verifyEmail(req.valid.body.token);
  res.json({ message: 'Xác thực email thành công' });
});

authRouter.post('/resend-verification', strict, validate(z.object({ email })), async (req, res) => {
  await auth.resendVerification(req.valid.body.email);
  res.json({ message: 'Nếu email hợp lệ, liên kết xác thực mới đã được gửi.' });
});

authRouter.post('/set-password', strict, validate(z.object({ token: z.string().length(64), password })), async (req, res) => {
  await auth.setPassword(req.valid.body.token, req.valid.body.password);
  res.json({ message: 'Đặt mật khẩu thành công' });
});

authRouter.post(
  '/claim-account',
  strict,
  validate(
    z.object({
      token: z.string().length(64),
      password,
      marketingEmail: marketing,
      acceptTerms: z.literal(true, { error: 'Bạn cần đồng ý điều khoản và chính sách dữ liệu cá nhân' }),
    }),
  ),
  async (req, res) => {
    await auth.claimGuest(req.valid.body.token, req.valid.body.password, { marketingEmail: req.valid.body.marketingEmail, ip: req.ip });
    res.json({ message: 'Đã tạo tài khoản. Bạn có thể đăng nhập và xem lại các đơn đã đặt.' });
  },
);

authRouter.post('/login', strict, validate(z.object({ email, password: z.string().min(1).max(200), otp: otp.optional() })), async (req, res) => {
  const result = await auth.login({
    ...req.valid.body,
    ip: req.ip,
    userAgent: req.get('user-agent'),
    cartSessionId: req.cookies?.[CART_COOKIE],
  });
  res.clearCookie(CART_COOKIE);
  res.json(result);
});

authRouter.get(
  '/config',
  json(async () => ({
    googleClientId: config.google.clientId || null,
    facebookAppId: config.facebook.appId || null,
    guest: {
      phoneOtpRequired: await isOn('GUEST_PHONE_OTP_REQUIRED'),
      turnstileSiteKey: config.turnstile.secret && (await isOn('GUEST_TURNSTILE_REQUIRED')) ? config.turnstile.siteKey || null : null,
    },
  })),
);

authRouter.post('/google', strict, validate(z.object({ idToken: z.string().min(20).max(4096) })), async (req, res) => {
  const result = await googleLogin({ ...req.valid.body, ip: req.ip, userAgent: req.get('user-agent'), cartSessionId: req.cookies?.[CART_COOKIE] });
  res.clearCookie(CART_COOKIE);
  res.json(result);
});

authRouter.post('/facebook', strict, validate(z.object({ accessToken: z.string().min(20).max(4096) })), async (req, res) => {
  const result = await facebookLogin({ ...req.valid.body, ip: req.ip, userAgent: req.get('user-agent'), cartSessionId: req.cookies?.[CART_COOKIE] });
  res.clearCookie(CART_COOKIE);
  res.json(result);
});

authRouter.post('/facebook/link', requireAuth, validate(z.object({ accessToken: z.string().min(20).max(4096) })), async (req, res) => {
  res.json(await linkFacebook(req.user, req.valid.body.accessToken));
});

const staffOnly = requireRole('STAFF', 'ADMIN');
authRouter.post(
  '/2fa/setup',
  staffOnly,
  json((req) => setupTotp(req.user)),
);
authRouter.post(
  '/2fa/enable',
  staffOnly,
  validate(z.object({ code: otp })),
  json((req) => enableTotp(req.user, req.valid.body.code)),
);
authRouter.post(
  '/2fa/disable',
  staffOnly,
  validate(z.object({ code: otp })),
  json((req) => disableTotp(req.user, req.valid.body.code)),
);

authRouter.post('/logout', requireAuth, async (req, res) => {
  await auth.logout(req.user.sessionId);
  res.json({ message: 'Đã đăng xuất' });
});

authRouter.get(
  '/sessions',
  requireAuth,
  json((req) => sessions.listSessions(req.user)),
);

authRouter.delete(
  '/sessions/:sessionId',
  requireAuth,
  validate(idParam('sessionId'), 'params'),
  json((req) => sessions.revokeSession(req.user, req.valid.params.sessionId)),
);

authRouter.post(
  '/logout-all',
  requireAuth,
  validate(z.object({ keepCurrent: z.boolean().optional() })),
  json((req) => sessions.revokeAll(req.user, req.valid.body)),
);

authRouter.post('/forgot-password', strict, validate(z.object({ email })), async (req, res) => {
  await auth.forgotPassword(req.valid.body.email);
  res.json({ message: 'Nếu email tồn tại, liên kết đặt lại mật khẩu đã được gửi.' });
});

authRouter.post('/reset-password', strict, validate(tokenBody.extend({ password })), async (req, res) => {
  await auth.resetPassword(req.valid.body.token, req.valid.body.password);
  res.json({ message: 'Đã đặt lại mật khẩu. Vui lòng đăng nhập lại.' });
});

authRouter.post(
  '/change-password',
  requireAuth,
  validate(z.object({ currentPassword: z.string().min(1).max(200), newPassword: password })),
  async (req, res) => {
    await auth.changePassword(req.user, req.valid.body);
    res.json({ message: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.' });
  },
);

authRouter.get(
  '/me',
  requireAuth,
  json((req) => auth.getMe(req.user)),
);

authRouter.patch(
  '/me',
  requireAuth,
  validate(
    z
      .object({
        fullName: z.string().trim().min(1).max(100).optional(),
        phone: phone.optional(),
        dateOfBirth: z.string().date().optional(),
        gender: z.enum(['Nam', 'Nữ', 'Khác']).optional(),
      })
      .refine((o) => Object.keys(o).length > 0, { message: 'Không có dữ liệu để cập nhật' }),
  ),
  async (req, res) => {
    res.json(await auth.updateProfile(req.user, req.valid.body));
  },
);

authRouter.get(
  '/me/consents',
  requireAuth,
  json((req) => getConsents(req.user.accountId)),
);

authRouter.post(
  '/unsubscribe',
  validate(z.object({ token: z.string().min(20).max(2000) })),
  json((req) => unsubscribe(req.valid.body.token, req.ip)),
);

authRouter.put(
  '/me/consents',
  requireAuth,
  validate(
    z.object({ marketingEmail: marketing, marketingSms: marketing }).refine((o) => Object.keys(o).length > 0, { message: 'Không có dữ liệu để cập nhật' }),
  ),
  json((req) => setMarketingConsent(req.user, req.valid.body, req.ip)),
);

authRouter.post(
  '/me/export',
  requireAuth,
  strict,
  validate(creds),
  json((req) => exportMyData(req.user, req.valid.body)),
);

authRouter.delete('/me', requireAuth, strict, validate(creds), async (req, res) => {
  await deleteMe(req.user, req.valid.body);
  res.json({ message: 'Đã xóa tài khoản. Thông tin cá nhân đã được ẩn danh.' });
});
