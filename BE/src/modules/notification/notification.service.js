import { drain, query } from '../../db.js';
import { getInt } from '../../lib/params.js';
import { notFound } from '../../utils/errors.js';
import { keyset } from '../../utils/pagination.js';

const SIZE = 20;

export async function listNotifications(accountId, { unread, cursor }) {
  const ks = keyset({ cursor, limit: SIZE, column: 'createdAt', id: 'notificationId' });
  const where = ['accountId = ?', ...(unread ? ['readAt IS NULL'] : []), ...(ks.where ? [ks.where] : [])];
  const rows = await query(
    `SELECT notificationId, type, title, body, refType, refId, readAt, createdAt FROM Notification
      WHERE ${where.join(' AND ')} ORDER BY ${ks.orderBy} LIMIT ?`,
    [accountId, ...ks.params, ks.limit],
  );
  return ks.finish(rows);
}

export async function unreadCount(accountId) {
  const [{ unread }] = await query('SELECT COUNT(*) AS unread FROM Notification WHERE accountId = ? AND readAt IS NULL', [accountId]);
  return { unread };
}

export async function markRead(accountId, notificationId) {
  const res = await query('UPDATE Notification SET readAt = COALESCE(readAt, NOW()) WHERE notificationId = ? AND accountId = ?', [notificationId, accountId]);
  if (!res.affectedRows) throw notFound('Không tìm thấy thông báo');
  return { notificationId, read: true };
}

export async function markAllRead(accountId) {
  const res = await query('UPDATE Notification SET readAt = NOW() WHERE accountId = ? AND readAt IS NULL', [accountId]);
  return { marked: res.affectedRows };
}

export async function removeNotification(accountId, notificationId) {
  const res = await query('DELETE FROM Notification WHERE notificationId = ? AND accountId = ?', [notificationId, accountId]);
  if (!res.affectedRows) throw notFound('Không tìm thấy thông báo');
  return { notificationId, deleted: true };
}

export async function cleanupNotifications() {
  const retainDays = await getInt('NOTIFICATION_RETAIN_DAYS');
  await drain('DELETE FROM Notification WHERE readAt IS NOT NULL AND readAt < NOW() - INTERVAL ? DAY', [retainDays]);
  await drain('DELETE FROM Notification WHERE createdAt < NOW() - INTERVAL ? DAY', [retainDays * 2]);
}
