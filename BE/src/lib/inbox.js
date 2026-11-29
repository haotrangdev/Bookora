import { query } from '../db.js';
import { uuid } from '../utils/security.js';

const pushNotification = (conn, { accountId, type, title, body, refType = null, refId = null, dedupeKey }) =>
  query(
    'INSERT IGNORE INTO Notification (notificationId, accountId, type, title, body, refType, refId, dedupeKey) VALUES (?,?,?,?,?,?,?,?)',
    [uuid(), accountId, type, title.slice(0, 200), body.slice(0, 500), refType, refId, dedupeKey.slice(0, 120)],
    conn,
  );

export async function pushToCustomer(conn, customerId, n) {
  if (!customerId) return;
  const [a] = await query(
    `SELECT a.accountId FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.customerId = ? AND a.status <> 'GUEST' AND a.deletedAt IS NULL`,
    [customerId],
    conn,
  );
  if (a) await pushNotification(conn, { accountId: a.accountId, ...n });
}
