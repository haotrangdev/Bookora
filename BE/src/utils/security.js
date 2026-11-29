import crypto from 'node:crypto';
import { config } from '../config.js';
import { ymdVN } from './date.js';

export const uuid = () => crypto.randomUUID();
export const randomToken = () => crypto.randomBytes(32).toString('hex');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const deriveKey = (k) => crypto.createHash('sha256').update(`data:${k}`).digest();

const digest = (v) =>
  crypto
    .createHash('sha256')
    .update(String(v ?? ''))
    .digest();
export const safeEqual = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

export function encryptText(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(config.dataKey), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}

export function decryptText(buf) {
  let err;
  for (const k of [config.dataKey, ...config.dataKeyPrev]) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(k), buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

function randomCode(prefix) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  return prefix + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export const datedCode = (prefix) => `${prefix}${ymdVN()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

export const randomOrderCode = () => randomCode('DH');
