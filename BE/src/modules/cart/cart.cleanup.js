import { drain, query, withTx } from '../../db.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { getInt } from '../../lib/params.js';

export async function cleanupCarts() {
  const guestDays = await getInt('GUEST_CART_TTL_DAYS');
  const memberDays = await getInt('MEMBER_CART_TTL_DAYS');
  await drain(`DELETE FROM CartItem WHERE customerId IS NULL AND updatedAt < NOW() - INTERVAL ? DAY`, [guestDays]);
  await drain(
    `DELETE FROM CartItem WHERE customerId IN (
       SELECT customerId FROM (SELECT customerId FROM CartItem WHERE customerId IS NOT NULL GROUP BY customerId HAVING MAX(updatedAt) < NOW() - INTERVAL ? DAY) x)`,
    [memberDays],
  );
}

export async function remindAbandonedCarts() {
  const hours = await getInt('ABANDONED_CART_HOURS');
  if (!hours) return { sent: 0 };
  const carts = await query(
    `SELECT ci.customerId, a.email, c.fullName, MAX(ci.updatedAt) AS lastAt
       FROM CartItem ci JOIN Customer c ON c.customerId = ci.customerId JOIN Account a ON a.accountId = c.accountId
       JOIN Edition e ON e.editionId = ci.editionId
      WHERE ci.customerId IN (SELECT customerId FROM CartItem WHERE customerId IS NOT NULL AND updatedAt > NOW() - INTERVAL 7 DAY) AND a.email NOT LIKE '%.invalid' AND e.businessStatus = 'ON_SALE'
      GROUP BY ci.customerId, a.email, c.fullName
     HAVING MAX(ci.updatedAt) < NOW() - INTERVAL ? HOUR AND MAX(ci.updatedAt) > NOW() - INTERVAL 7 DAY AND SUM(ci.remindedAt IS NOT NULL) = 0
      LIMIT 200`,
    [hours],
  );
  let sent = 0;
  for (const c of carts) {
    await withTx(async (conn) => {
      const res = await query('UPDATE CartItem SET remindedAt = NOW() WHERE customerId = ? AND remindedAt IS NULL', [c.customerId], conn);
      if (!res.affectedRows) return;
      const items = await query(
        `SELECT w.title, ci.quantity FROM CartItem ci JOIN Edition e ON e.editionId = ci.editionId JOIN Work w ON w.workId = e.workId WHERE ci.customerId = ? ORDER BY ci.addedAt LIMIT 5`,
        [c.customerId],
        conn,
      );
      await enqueueEmail(conn, {
        dedupeKey: `abandoned-cart:${c.customerId}:${new Date(c.lastAt).getTime()}`,
        to: c.email,
        subject: 'Giỏ hàng của bạn vẫn đang chờ',
        body: `Xin chào ${c.fullName},\n\nBạn còn sách trong giỏ hàng:\n${items.map((i) => `- ${i.title} x${i.quantity}`).join('\n')}\n\nSố lượng có hạn, bạn nên hoàn tất đơn sớm.`,
      });
      sent++;
    });
  }
  return { sent };
}
