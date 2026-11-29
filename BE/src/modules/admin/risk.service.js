import { query, withTx } from '../../db.js';
import { audit, auditSystem } from '../../lib/audit.js';
import { getInt, isOn } from '../../lib/params.js';
import { conflict, notFound } from '../../utils/errors.js';

export async function setRiskFlag(actor, customerId, flag, reason) {
  return withTx(async (conn) => {
    const [c] = await query('SELECT riskFlag FROM Customer WHERE customerId = ? FOR UPDATE', [customerId], conn);
    if (!c) throw notFound('Không tìm thấy khách hàng');
    if (Boolean(c.riskFlag) === flag) throw conflict(flag ? 'Khách đã có cờ rủi ro' : 'Khách chưa có cờ rủi ro', 'RISK_FLAG_UNCHANGED');
    await query('UPDATE Customer SET riskFlag = ?, riskReviewedAt = NOW() WHERE customerId = ?', [flag, customerId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: flag ? 'SET_RISK_FLAG' : 'CLEAR_RISK_FLAG',
      entityType: 'CUSTOMER',
      entityId: customerId,
      oldValue: { riskFlag: Boolean(c.riskFlag) },
      newValue: { riskFlag: flag },
      reason,
    });
    return { customerId, riskFlag: flag };
  });
}

export async function reviewRisk() {
  if (!(await isOn('RISK_AUTO'))) return 0;
  const [codLimit, codDays, retLimit] = await Promise.all([
    getInt('COD_DISABLE_RETURNED_COUNT'),
    getInt('COD_DISABLE_WINDOW_DAYS'),
    getInt('RISK_RETURN_REQUESTS_90D'),
  ]);
  const rows = await query(
    `SELECT t.customerId, SUM(t.kind = 'COD') AS codReturned, SUM(t.kind = 'RET') AS returnRequests
       FROM (
         SELECT o.customerId, 'COD' AS kind, COALESCE(o.completedAt, o.createdAt) AS at
           FROM Orders o
          WHERE o.paymentMethod = 'COD' AND o.orderStatus = 'RETURNED_TO_WAREHOUSE'
            AND NOT EXISTS (SELECT 1 FROM ReturnRequest r WHERE r.orderId = o.orderId)
            AND COALESCE(o.completedAt, o.createdAt) >= NOW() - INTERVAL ? DAY
         UNION ALL
         SELECT r.customerId, 'RET', r.createdAt FROM ReturnRequest r WHERE r.status <> 'REJECTED' AND r.createdAt >= NOW() - INTERVAL 90 DAY
       ) t JOIN Customer c ON c.customerId = t.customerId
      WHERE c.riskFlag = FALSE AND (c.riskReviewedAt IS NULL OR t.at > c.riskReviewedAt)
      GROUP BY t.customerId`,
    [codDays],
  );
  let flagged = 0;
  for (const r of rows) {
    const hits = [];
    if (codLimit > 0 && Number(r.codReturned) >= codLimit) hits.push(`${r.codReturned} đơn COD hoàn về trong ${codDays} ngày`);
    if (retLimit > 0 && Number(r.returnRequests) >= retLimit) hits.push(`${r.returnRequests} yêu cầu đổi trả trong 90 ngày`);
    if (!hits.length) continue;
    flagged += await withTx(async (conn) => {
      const res = await query('UPDATE Customer SET riskFlag = TRUE WHERE customerId = ? AND riskFlag = FALSE', [r.customerId], conn);
      if (!res.affectedRows) return 0;
      await auditSystem(conn, {
        rule: 'RISK_AUTO',
        params: { codLimit, codDays, retLimit },
        action: 'SET_RISK_FLAG',
        entityType: 'CUSTOMER',
        entityId: r.customerId,
        oldValue: { riskFlag: false },
        newValue: { riskFlag: true },
        reason: hits.join('; '),
      });
      return 1;
    });
  }
  return flagged;
}

const KEYS = {
  PHONE: `SELECT customerId, phone AS k FROM Customer WHERE phone IS NOT NULL AND phone <> ''
          UNION SELECT customerId, phone FROM Address WHERE phone <> ''`,
  ADDRESS: `SELECT customerId, LOWER(TRIM(CONCAT_WS(' | ', detail, ward, province))) AS k FROM Address`,
};

export async function sharedContacts({ type, minAccounts }) {
  const groups = await query(
    `SELECT k, COUNT(DISTINCT x.customerId) AS accounts FROM (${KEYS[type]}) x
       JOIN Customer c ON c.customerId = x.customerId JOIN Account a ON a.accountId = c.accountId AND a.deletedAt IS NULL
      GROUP BY k HAVING accounts >= ? ORDER BY accounts DESC, k LIMIT 50`,
    [minAccounts],
  );
  if (!groups.length) return { type, items: [] };
  const members = await query(
    `SELECT x.k, c.customerId, c.fullName, c.riskFlag, a.email, (SELECT COUNT(*) FROM Orders o WHERE o.customerId = c.customerId) AS orders
       FROM (${KEYS[type]}) x JOIN Customer c ON c.customerId = x.customerId JOIN Account a ON a.accountId = c.accountId AND a.deletedAt IS NULL
      WHERE x.k IN (?) GROUP BY x.k, c.customerId, c.fullName, c.riskFlag, a.email ORDER BY c.fullName`,
    [groups.map((g) => g.k)],
  );
  return {
    type,
    items: groups.map((g) => ({
      value: g.k,
      accounts: Number(g.accounts),
      customers: members.filter((m) => m.k === g.k).map(({ k, orders, riskFlag, ...m }) => ({ ...m, riskFlag: Boolean(riskFlag), orders: Number(orders) })),
    })),
  };
}
