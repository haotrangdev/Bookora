import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, nameLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const CUSTOMER_SORT = { createdAt: 'c.createdAt', fullName: 'c.fullName', email: 'a.email', lastLoginAt: 'a.lastLoginAt', orderCount: 'orderCount' };

export async function listCustomers({ q, status, risk, page: p, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = ['a.deletedAt IS NULL'],
    params = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const n = nameLike(['c.fullName'], q);
    where.push(`(${n.sql} OR a.email LIKE ? OR c.phone LIKE ?)`);
    params.push(...n.params, like, like);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  if (risk) where.push('c.riskFlag = TRUE');
  const from = `FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE ${where.join(' AND ')}`;
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${from}`, params);
  const rows = await query(
    `SELECT c.customerId, a.accountId, c.fullName, a.email, c.phone, a.status, a.lastLoginAt, c.riskFlag, c.createdAt,
            (SELECT COUNT(*) FROM Orders o WHERE o.customerId = c.customerId) AS orderCount
       ${from} ORDER BY ${sortBy(CUSTOMER_SORT, sort, 'c.createdAt DESC, c.customerId')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(p, pageSize)],
  );
  return paged(rows, total, p, pageSize);
}

export async function getCustomer(customerId) {
  const [c] = await query(
    `SELECT c.customerId, a.accountId, c.fullName, a.email, c.phone, c.dateOfBirth, c.gender, c.riskFlag, a.status, a.lockReason, a.lastLoginAt, c.createdAt
       FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.customerId = ?`,
    [customerId],
  );
  if (!c) throw notFound('Không tìm thấy khách hàng');
  const addresses = await query('SELECT * FROM Address WHERE customerId = ? ORDER BY isDefault DESC, lastUsedAt DESC', [customerId]);
  const orders = await query(
    `SELECT orderId, orderCode, orderStatus, paymentStatus, shippingStatus, paymentMethod, totalAmount, createdAt FROM Orders WHERE customerId = ? ORDER BY createdAt DESC LIMIT 50`,
    [customerId],
  );
  return { ...c, addresses, orders };
}

export async function listStaff({ q, page: p }) {
  const n = q ? nameLike(['s.fullName'], q) : null;
  const where = q ? `WHERE ${n.sql} OR a.email LIKE ?` : '',
    params = q ? [...n.params, `%${escapeLike(q)}%`] : [];
  const from = `FROM Staff s JOIN Account a ON a.accountId = s.accountId ${where}`;
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${from}`, params);
  const rows = await query(
    `SELECT s.staffId, a.accountId, s.fullName, a.email, s.phone, s.position, s.jobRole, a.role, a.status, a.lastLoginAt, s.createdAt ${from} ORDER BY s.createdAt DESC, s.staffId LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(p, PAGE_SIZE.DEFAULT)],
  );
  return paged(rows, total, p, PAGE_SIZE.DEFAULT);
}
