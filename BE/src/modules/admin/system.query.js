import { query } from '../../db.js';
import { keyset, limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';

export const listParams = () => query('SELECT paramKey, paramValue, description, updatedAt FROM SystemParameter ORDER BY paramKey');

export async function listAuditLogs({ actorId, entityType, entityId, action, from, to, page, cursor }) {
  const where = [],
    params = [];
  if (actorId) {
    where.push('l.actorId = ?');
    params.push(actorId);
  }
  if (entityType) {
    where.push('l.entityType = ?');
    params.push(entityType.toUpperCase());
  }
  if (entityId) {
    where.push('l.entityId = ?');
    params.push(entityId);
  }
  if (action) {
    where.push('l.action = ?');
    params.push(action.toUpperCase());
  }
  if (from) {
    where.push('l.createdAt >= ?');
    params.push(from);
  }
  if (to) {
    where.push('l.createdAt < ?');
    params.push(to);
  }
  const ks = cursor === undefined ? null : keyset({ cursor, limit: PAGE_SIZE.LARGE, column: 'l.createdAt', id: 'l.logId' });
  if (ks?.where) {
    where.push(ks.where);
    params.push(...ks.params);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = ks ? 0 : (await query(`SELECT COUNT(*) AS total FROM AuditLog l ${w}`, params))[0].total;
  const items = await query(
    `SELECT l.logId, l.actorId, a.email AS actorEmail, l.action, l.entityType, l.entityId, l.oldValue, l.newValue, l.reason, l.createdAt
       FROM AuditLog l LEFT JOIN Account a ON a.accountId = l.actorId ${w} ORDER BY ${ks ? ks.orderBy : 'l.createdAt DESC, l.logId'} LIMIT ? OFFSET ?`,
    [...params, ...(ks ? [ks.limit, 0] : limitOffset(page, PAGE_SIZE.LARGE))],
  );
  return ks ? ks.finish(items) : paged(items, total, page, PAGE_SIZE.LARGE);
}
