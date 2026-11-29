import { query, withTx } from '../../db.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { auditSystem } from '../../lib/audit.js';
import { getInt, isOn } from '../../lib/params.js';
import { isoDateVN } from '../../utils/date.js';
import { uuid } from '../../utils/security.js';
import { unsubscribeUrl } from '../auth/index.js';

export async function issueBirthdayCodes() {
  if (!(await isOn('BIRTHDAY_ENABLED'))) return 0;
  const [percent, maxDiscount, days] = await Promise.all([getInt('BIRTHDAY_PERCENT'), getInt('BIRTHDAY_MAX_DISCOUNT'), getInt('BIRTHDAY_VALID_DAYS')]);
  const today = isoDateVN();
  const year = today.slice(0, 4);
  const people = await query(
    `SELECT c.customerId, c.fullName, a.accountId, a.email FROM Customer c JOIN Account a ON a.accountId = c.accountId
      WHERE c.dateOfBirth IS NOT NULL AND DATE_FORMAT(c.dateOfBirth, '%m-%d') = ? AND a.status = 'ACTIVE' AND a.deletedAt IS NULL AND a.email NOT LIKE '%.invalid'
        AND (SELECT granted FROM ConsentLog l WHERE l.accountId = a.accountId AND l.purpose = 'MARKETING_EMAIL' ORDER BY l.createdAt DESC LIMIT 1) = 1
        AND NOT EXISTS (SELECT 1 FROM DiscountCode d WHERE d.customerId = c.customerId AND d.code LIKE ?)
      LIMIT 500`,
    [today.slice(5), `BD${year}%`],
  );
  let issued = 0;
  for (const p of people) {
    issued += await withTx(async (conn) => {
      const code = `BD${year}${uuid().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
      const id = uuid();
      await query(
        `INSERT INTO DiscountCode (discountCodeId, code, type, value, maxDiscount, totalUsageLimit, perCustomerLimit, excludeOnSale, startAt, endAt, customerId)
         VALUES (?,?, 'PERCENT', ?, ?, 1, 1, FALSE, NOW(), NOW() + INTERVAL ? DAY, ?)`,
        [id, code, percent, maxDiscount > 0 ? maxDiscount : null, days, p.customerId],
        conn,
      );
      await auditSystem(conn, {
        rule: 'BIRTHDAY_ENABLED',
        params: { percent, maxDiscount, days },
        action: 'CREATE',
        entityType: 'DISCOUNT_CODE',
        entityId: id,
        newValue: { code, customerId: p.customerId },
        reason: 'Mã sinh nhật',
      });
      await enqueueEmail(conn, {
        dedupeKey: `birthday:${p.customerId}:${year}`,
        to: p.email,
        subject: 'Chúc mừng sinh nhật! Quà tặng dành riêng cho bạn',
        body: `Xin chào ${p.fullName},\n\nChúc bạn sinh nhật vui vẻ! Mã giảm ${percent}%${maxDiscount > 0 ? ` (tối đa ${maxDiscount.toLocaleString('vi-VN')}đ)` : ''} dành riêng cho bạn: ${code}\nMã dùng một lần, hiệu lực ${days} ngày.\n\nKhông muốn nhận email ưu đãi? Hủy đăng ký: ${unsubscribeUrl(p.accountId)}`,
      });
      return 1;
    });
  }
  return issued;
}
