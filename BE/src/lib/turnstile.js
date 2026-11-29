import { config } from '../config.js';
import { getInt } from './params.js';
import { AppError, forbidden } from '../utils/errors.js';

export async function verifyTurnstile(token, ip) {
  if (!(await getInt('GUEST_TURNSTILE_REQUIRED'))) return;
  const secret = config.turnstile.secret;
  if (!secret) {
    if (config.isProd) throw new AppError(503, 'TURNSTILE_NOT_CONFIGURED', 'Chưa cấu hình TURNSTILE_SECRET');
    return;
  }
  if (!token) throw forbidden('Vui lòng hoàn tất xác minh chống spam', 'TURNSTILE_FAILED');
  let ok = false;
  try {
    const res = await fetch(config.turnstile.verifyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
    });
    ok = (await res.json()).success === true;
  } catch {
    throw new AppError(503, 'TURNSTILE_UNAVAILABLE', 'Không xác minh được, vui lòng thử lại sau');
  }
  if (!ok) throw forbidden('Xác minh chống spam không hợp lệ', 'TURNSTILE_FAILED');
}
