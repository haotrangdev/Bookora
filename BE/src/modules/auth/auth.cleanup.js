import { drain } from '../../db.js';
import { getInt } from '../../lib/params.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';

export async function cleanupAuth() {
  const days = await getInt('UNVERIFIED_ACCOUNT_TTL_DAYS');
  const staleWhere = `status='${ACCOUNT_STATUS.UNVERIFIED}' AND role='${ROLE.CUSTOMER}' AND createdAt < NOW() - INTERVAL ? DAY`;
  const stale = `SELECT accountId FROM Account WHERE ${staleWhere}`;
  await drain(`DELETE FROM AuthToken WHERE accountId IN (${stale})`, [days]);
  await drain(`DELETE FROM UserSession WHERE accountId IN (${stale})`, [days]);
  await drain(`DELETE FROM Customer WHERE accountId IN (${stale})`, [days]);
  await drain(`DELETE FROM Account WHERE ${staleWhere}`, [days]);

  await drain(`DELETE FROM UserSession WHERE expiresAt < NOW() - INTERVAL 7 DAY OR revokedAt < NOW() - INTERVAL 7 DAY`);
  await drain(`DELETE FROM AuthToken WHERE expiresAt < NOW() - INTERVAL 7 DAY`);
  await drain(`DELETE FROM LoginAttempt WHERE updatedAt < NOW() - INTERVAL 1 DAY`);
}
