import { query, withTx } from '../../db.js';
import { config } from '../../config.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { getInt } from '../../lib/params.js';

const MAX_TITLES = 5;

export async function remindReviews() {
  const days = await getInt('REVIEW_REMIND_DAYS');
  if (!days) return { sent: 0 };
  const windowDays = await getInt('REVIEW_WINDOW_DAYS');
  const orders = await query(
    `SELECT o.orderId, o.orderCode, o.customerId, a.email, c.fullName
       FROM Orders o JOIN Customer c ON c.customerId = o.customerId JOIN Account a ON a.accountId = c.accountId
      WHERE o.orderStatus = 'COMPLETED' AND o.reviewRemindedAt IS NULL AND o.deliveredAt IS NOT NULL
        AND o.deliveredAt <= NOW() - INTERVAL ? DAY AND o.deliveredAt > NOW() - INTERVAL ? DAY
        AND a.status = 'ACTIVE' AND a.email NOT LIKE '%.invalid'
        AND NOT EXISTS (SELECT 1 FROM ReturnRequest r WHERE r.orderId = o.orderId)
      ORDER BY o.deliveredAt LIMIT 200`,
    [days, Math.max(windowDays - 1, days)],
  );
  let sent = 0;
  for (const o of orders) {
    sent += await withTx(async (conn) => {
      const res = await query('UPDATE Orders SET reviewRemindedAt = NOW() WHERE orderId = ? AND reviewRemindedAt IS NULL', [o.orderId], conn);
      if (!res.affectedRows) return 0;
      const titles = await query(
        `SELECT DISTINCT w.title FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
          WHERE oi.orderId = ? AND NOT EXISTS (SELECT 1 FROM Review r WHERE r.customerId = ? AND r.workId = e.workId)
          ORDER BY w.title LIMIT ?`,
        [o.orderId, o.customerId, MAX_TITLES],
        conn,
      );
      if (!titles.length) return 0;
      await enqueueEmail(conn, {
        dedupeKey: `review-remind:${o.orderId}`,
        to: o.email,
        subject: `Bạn thấy đơn ${o.orderCode} thế nào?`,
        body: `Xin chào ${o.fullName},\n\nĐơn ${o.orderCode} đã được giao. Mời bạn đánh giá để giúp độc giả khác chọn sách:\n${titles.map((t) => `- ${t.title}`).join('\n')}\n\nVào mục Đơn hàng của bạn tại ${config.appUrl} để viết đánh giá (còn ${windowDays} ngày kể từ khi giao).`,
      });
      return 1;
    });
  }
  return { sent };
}
