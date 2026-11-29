import { createHmac } from 'node:crypto';
import { config } from '../../config.js';
import { safeEqual } from '../../utils/security.js';

const sign = (orderId, exp) => createHmac('sha256', `guest-order:${config.jwtSecret}`).update(`${orderId}.${exp}`).digest('base64url');

export function signGuestToken(orderId, ttlMs) {
  const exp = Math.floor((Date.now() + ttlMs) / 1000);
  return `${exp}.${sign(orderId, exp)}`;
}

export function verifyGuestToken(orderId, token) {
  const [exp, mac, extra] = String(token ?? '').split('.');
  if (!exp || !mac || extra !== undefined || !/^\d{1,12}$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
  return safeEqual(mac, sign(orderId, exp));
}
