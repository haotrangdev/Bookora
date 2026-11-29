import { config } from '../../config.js';
import { query, withTx } from '../../db.js';
import { AppError, conflict, forbidden, unauthorized } from '../../utils/errors.js';
import { normalizeEmail } from '../../utils/text.js';
import { createSocialCustomer, findGuestByEmail, sendClaimEmail, sendVerifyEmail, sendVerifyEmailIfDue, startSession } from './auth.service.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';

const TIMEOUT_MS = 8000;

async function graph(path, params) {
  let res;
  try {
    res = await fetch(`${config.facebook.graphUrl}${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new AppError(502, 'FACEBOOK_UNAVAILABLE', 'Không kết nối được Facebook, vui lòng thử lại');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.error) throw unauthorized('Facebook access token không hợp lệ', 'INVALID_FACEBOOK_TOKEN');
  return body;
}

export async function verifyFacebookToken(accessToken) {
  const { appId, appSecret } = config.facebook;
  if (!appId || !appSecret) throw new AppError(503, 'FACEBOOK_NOT_CONFIGURED', 'Chưa cấu hình FACEBOOK_APP_ID / FACEBOOK_APP_SECRET');
  const { data } = await graph('/debug_token', { input_token: accessToken, access_token: `${appId}|${appSecret}` });
  if (!data?.is_valid || String(data.app_id) !== String(appId)) throw unauthorized('Facebook access token không hợp lệ', 'INVALID_FACEBOOK_TOKEN');
  const me = await graph('/me', { fields: 'id,name,email', access_token: accessToken });
  if (!me.id || String(me.id) !== String(data.user_id)) throw unauthorized('Facebook access token không hợp lệ', 'INVALID_FACEBOOK_TOKEN');
  return me;
}

export async function facebookLogin({ accessToken, ip, userAgent, cartSessionId }) {
  const f = await verifyFacebookToken(accessToken);
  if (!f.email) throw forbidden('Tài khoản Facebook không cung cấp email. Hãy cấp quyền email hoặc dùng cách đăng nhập khác.', 'FACEBOOK_EMAIL_MISSING');
  const email = normalizeEmail(f.email);

  const out = await withTx(async (conn) => {
    let [acc] = await query('SELECT * FROM Account WHERE facebookId = ? AND deletedAt IS NULL FOR UPDATE', [f.id], conn);
    const byFacebook = !!acc;
    if (!acc) [acc] = await query('SELECT * FROM Account WHERE email = ? AND deletedAt IS NULL FOR UPDATE', [email], conn);
    if (acc && acc.role !== ROLE.CUSTOMER) throw forbidden('Tài khoản nhân viên không đăng nhập bằng Facebook', 'FACEBOOK_NOT_ALLOWED');
    if (acc?.status === ACCOUNT_STATUS.GUEST)
      throw forbidden('Email này gắn với đơn hàng đặt không cần tài khoản, chưa thể đăng nhập bằng Facebook', 'GUEST_ACCOUNT');
    if (acc?.status === ACCOUNT_STATUS.LOCKED) throw forbidden('Tài khoản đã bị khóa', 'ACCOUNT_LOCKED');
    if (acc?.facebookId && acc.facebookId !== f.id) throw forbidden('Email này đã liên kết với tài khoản Facebook khác', 'FACEBOOK_ACCOUNT_MISMATCH');
    if (acc && !byFacebook) {
      if (acc.status === ACCOUNT_STATUS.UNVERIFIED)
        throw forbidden(
          'Email này đã được đăng ký nhưng chưa xác thực. Hãy xác thực email trước, rồi liên kết Facebook sau khi đăng nhập.',
          'EMAIL_NOT_VERIFIED',
        );
      throw conflict(
        'Email này đã có tài khoản. Hãy đăng nhập bằng mật khẩu (hoặc Google) rồi liên kết Facebook trong phần tài khoản.',
        'FACEBOOK_LINK_REQUIRED',
      );
    }

    if (!acc) {
      const guest = await findGuestByEmail(conn, email);
      if (guest) {
        await sendClaimEmail(conn, guest.accountId, email);
        return { pending: true };
      }
    }
    if (!acc) {
      const accountId = await createSocialCustomer(conn, { idColumn: 'facebookId', socialId: f.id, email, name: f.name, verified: false });
      await sendVerifyEmail(conn, accountId, email, { fresh: true });
      return { pending: true };
    }
    if (acc.status === ACCOUNT_STATUS.UNVERIFIED) {
      await sendVerifyEmailIfDue(conn, acc.accountId, email);
      return { pending: true };
    }

    return startSession(conn, acc, { ip, userAgent, cartSessionId });
  });
  if (out.pending)
    throw forbidden(
      'Chúng tôi đã gửi email xác thực tới địa chỉ email Facebook của bạn. Hãy mở liên kết rồi đăng nhập lại bằng Facebook.',
      'EMAIL_NOT_VERIFIED',
    );
  return out;
}

export async function linkFacebook(user, accessToken) {
  const f = await verifyFacebookToken(accessToken);
  return withTx(async (conn) => {
    const [acc] = await query('SELECT accountId, role, facebookId FROM Account WHERE accountId = ? AND deletedAt IS NULL FOR UPDATE', [user.accountId], conn);
    if (!acc) throw unauthorized();
    if (acc.role !== ROLE.CUSTOMER) throw forbidden('Tài khoản nhân viên không liên kết Facebook', 'FACEBOOK_NOT_ALLOWED');
    if (acc.facebookId === f.id) return { linked: true };
    if (acc.facebookId) throw conflict('Tài khoản đã liên kết với một tài khoản Facebook khác', 'FACEBOOK_ALREADY_LINKED');
    const [taken] = await query('SELECT accountId FROM Account WHERE facebookId = ? AND deletedAt IS NULL', [f.id], conn);
    if (taken) throw conflict('Tài khoản Facebook này đã liên kết với tài khoản khác', 'FACEBOOK_ACCOUNT_TAKEN');
    await query('UPDATE Account SET facebookId = ? WHERE accountId = ?', [f.id, acc.accountId], conn);
    return { linked: true };
  });
}
