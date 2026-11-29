import { query, withTx } from '../../db.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { pushToCustomer } from '../../lib/inbox.js';
import { uuid } from '../../utils/security.js';
import { notFound, unprocessable } from '../../utils/errors.js';

const MAX_FOLLOWS = 100;
const TABLE = { AUTHOR: ['Author', 'authorId', 'name'], SERIES: ['Series', 'seriesId', 'name'] };

export async function follow(customerId, type, targetId) {
  const [table, key] = TABLE[type];
  const [t] = await query(`SELECT 1 FROM ${table} WHERE ${key} = ?`, [targetId]);
  if (!t) throw notFound('Không tìm thấy tác giả hoặc bộ sách');
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM Follow WHERE customerId = ?', [customerId]);
  if (n >= MAX_FOLLOWS) throw unprocessable(`Chỉ theo dõi tối đa ${MAX_FOLLOWS} mục`, 'FOLLOW_LIMIT');
  const r = await query('INSERT IGNORE INTO Follow (followId, customerId, targetType, targetId) VALUES (?,?,?,?)', [uuid(), customerId, type, targetId]);
  return { targetType: type, targetId, added: r.affectedRows === 1 };
}

export async function unfollow(customerId, type, targetId) {
  const r = await query('DELETE FROM Follow WHERE customerId = ? AND targetType = ? AND targetId = ?', [customerId, type, targetId]);
  return { targetType: type, targetId, removed: r.affectedRows === 1 };
}

export const listFollows = (customerId) =>
  query(
    `SELECT f.targetType, f.targetId, COALESCE(a.name, s.name) AS name, f.createdAt
       FROM Follow f LEFT JOIN Author a ON f.targetType = 'AUTHOR' AND a.authorId = f.targetId LEFT JOIN Series s ON f.targetType = 'SERIES' AND s.seriesId = f.targetId
      WHERE f.customerId = ? ORDER BY f.createdAt DESC`,
    [customerId],
  );

export async function notifyNewEditions() {
  const rows = await query(
    `SELECT f.followId, f.customerId, a.email, c.fullName, e.editionId, w.title
       FROM Follow f JOIN Customer c ON c.customerId = f.customerId JOIN Account a ON a.accountId = c.accountId AND a.status = 'ACTIVE' AND a.deletedAt IS NULL
       JOIN (SELECT f2.followId, w2.workId FROM Follow f2 JOIN Work w2 ON w2.seriesId = f2.targetId WHERE f2.targetType = 'SERIES'
             UNION
             SELECT f2.followId, wa.workId FROM Follow f2 JOIN WorkAuthor wa ON wa.authorId = f2.targetId WHERE f2.targetType = 'AUTHOR') fw ON fw.followId = f.followId
       JOIN Work w ON w.workId = fw.workId
       JOIN Edition e ON e.workId = w.workId AND e.businessStatus = 'ON_SALE' AND COALESCE(e.onSaleAt, e.createdAt) > f.lastNotifiedAt
      ORDER BY COALESCE(e.onSaleAt, e.createdAt) LIMIT 2000`,
  );
  const byCustomer = new Map();
  for (const r of rows) byCustomer.set(r.customerId, [...(byCustomer.get(r.customerId) ?? []), r]);
  let sent = 0;
  for (const list of byCustomer.values()) {
    const titles = [...new Map(list.map((r) => [r.editionId, r.title])).values()].slice(0, 10);
    const followIds = [...new Set(list.map((r) => r.followId))];
    const done = await withTx(async (conn) => {
      const res = await query('UPDATE Follow SET lastNotifiedAt = NOW() WHERE followId IN (?) AND lastNotifiedAt < NOW()', [followIds], conn);
      if (!res.affectedRows) return false;
      await enqueueEmail(conn, {
        dedupeKey: `follow-new:${list[0].customerId}:${Date.now()}`,
        to: list[0].email,
        subject: 'Sách mới từ tác giả / bộ sách bạn theo dõi',
        body: `Xin chào ${list[0].fullName},\n\nBookora vừa có sách mới:\n${titles.map((t) => `- ${t}`).join('\n')}\n\nBạn có thể bỏ theo dõi bất cứ lúc nào trong mục "Đang theo dõi".`,
      });
      await pushToCustomer(conn, list[0].customerId, {
        type: 'FOLLOW_NEW_EDITION',
        title: 'Sách mới từ tác giả / bộ sách bạn theo dõi',
        body: titles.join(', '),
        dedupeKey: `follow-new:${list[0].customerId}:${Date.now()}`,
      });
      return true;
    });
    if (done) sent++;
  }
  return { sent };
}
