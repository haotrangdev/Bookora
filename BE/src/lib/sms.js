import { config } from '../config.js';
import { AppError } from '../utils/errors.js';
import { logIntegration } from './integrationLog.js';
import { logger } from './logger.js';

export const testSms = [];

const toLocalPhone = (e164) => String(e164).replace(/^\+?84/, '0');

async function sendSpeedSms(phone, text) {
  const { speedsmsToken: token, speedsmsSender: sender, speedsmsType: type, speedsmsUrl: url } = config.sms;
  if (!token) throw new AppError(503, 'SMS_NOT_CONFIGURED', 'Chưa cấu hình SPEEDSMS_ACCESS_TOKEN');
  let body;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${token}:x`).toString('base64')}` },
      body: JSON.stringify({ to: [toLocalPhone(phone)], content: text, sms_type: type, ...(sender ? { sender } : {}) }),
    });
    body = await res.json();
  } catch {
    throw new AppError(503, 'SMS_UNAVAILABLE', 'Không gửi được tin nhắn, vui lòng thử lại sau');
  }
  await logIntegration({ provider: 'SPEEDSMS', endpoint: 'sms/send', success: body?.status === 'success' });
  if (body?.status !== 'success') throw new AppError(502, 'SMS_FAILED', 'Nhà cung cấp SMS từ chối gửi tin nhắn');
}

export async function sendSms(phone, text) {
  if (config.nodeEnv === 'test') {
    testSms.push({ phone, text });
    return;
  }
  if (config.sms.driver === 'speedsms') return sendSpeedSms(phone, text);
  if (config.isProd) throw new AppError(503, 'SMS_NOT_CONFIGURED', 'Chưa cấu hình nhà cung cấp SMS (đặt SMS_DRIVER=speedsms)');
  logger.info({ scope: 'sms:dev', to: phone, text }, 'sms dev');
}
