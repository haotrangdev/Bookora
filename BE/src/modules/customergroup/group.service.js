import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { getInt } from '../../lib/params.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { getGroup } from './group.query.js';

async function assertPercent(percent) {
  const max = await getInt('GROUP_DISCOUNT_MAX_PERCENT');
  if (percent > max) throw unprocessable(`Chiết khấu nhóm tối đa ${max}%`, 'GROUP_PERCENT_TOO_HIGH', { max });
}

export async function createGroup(actor, d) {
  await assertPercent(d.discountPercent);
  await withTx(async (conn) => {
    const [dup] = await query('SELECT groupCode FROM CustomerGroup WHERE groupCode = ?', [d.groupCode], conn);
    if (dup) throw conflict('Mã nhóm đã tồn tại', 'GROUP_CODE_TAKEN');
    await query('INSERT INTO CustomerGroup (groupCode, name, discountPercent) VALUES (?,?,?)', [d.groupCode, d.name, d.discountPercent], conn);
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'CUSTOMER_GROUP', entityId: d.groupCode, newValue: d });
  });
  return getGroup(d.groupCode);
}

export async function updateGroup(actor, groupCode, d) {
  if (d.discountPercent !== undefined) await assertPercent(d.discountPercent);
  await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM CustomerGroup WHERE groupCode = ? FOR UPDATE', [groupCode], conn);
    if (!cur) throw notFound('Không tìm thấy nhóm khách', 'GROUP_NOT_FOUND');
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
    await query(
      'UPDATE CustomerGroup SET name = ?, discountPercent = ?, status = ? WHERE groupCode = ?',
      [next.name, next.discountPercent, next.status, groupCode],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'CUSTOMER_GROUP', entityId: groupCode, oldValue: cur, newValue: d });
  });
  return getGroup(groupCode);
}

export async function assignGroup(actor, customerId, groupCode) {
  return withTx(async (conn) => {
    const [c] = await query('SELECT customerId, groupCode FROM Customer WHERE customerId = ? FOR UPDATE', [customerId], conn);
    if (!c) throw notFound('Không tìm thấy khách hàng');
    if (groupCode) {
      const [g] = await query('SELECT groupCode FROM CustomerGroup WHERE groupCode = ?', [groupCode], conn);
      if (!g) throw notFound('Không tìm thấy nhóm khách', 'GROUP_NOT_FOUND');
    }
    await query('UPDATE Customer SET groupCode = ? WHERE customerId = ?', [groupCode, customerId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'ASSIGN_GROUP',
      entityType: 'CUSTOMER',
      entityId: customerId,
      oldValue: { groupCode: c.groupCode },
      newValue: { groupCode },
    });
    return { customerId, groupCode };
  });
}
