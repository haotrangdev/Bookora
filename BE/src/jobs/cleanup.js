import { drain } from '../db.js';
import { getInt } from '../lib/params.js';

export async function cleanupLogs() {
  const [logDays, outboxDays, payloadDays] = await Promise.all([getInt('LOG_RETAIN_DAYS'), getInt('OUTBOX_RETAIN_DAYS'), getInt('PAYLOAD_RETAIN_DAYS')]);
  await drain('DELETE FROM IntegrationLog WHERE createdAt < NOW() - INTERVAL ? DAY', [logDays]);
  await drain(`DELETE FROM EmailOutbox WHERE status = 'SENT' AND sentAt < NOW() - INTERVAL ? DAY`, [outboxDays]);
  await drain('UPDATE PaymentTransaction SET rawPayload = NULL WHERE rawPayload IS NOT NULL AND createdAt < NOW() - INTERVAL ? DAY', [payloadDays]);
}
