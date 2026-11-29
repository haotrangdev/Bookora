import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { notFound, conflict } from '../../utils/errors.js';

export async function createSupplier(actor, d) {
  return withTx(async (conn) => {
    const [dup] = await query('SELECT supplierId FROM Supplier WHERE name = ? AND phone = ? LIMIT 1', [d.name, d.phone], conn);
    if (dup) throw conflict('Nhà cung cấp này đã tồn tại (trùng tên và số điện thoại)', 'SUPPLIER_EXISTS');
    const supplierId = uuid();
    await query(
      `INSERT INTO Supplier (supplierId, name, phone, email, address, leadTimeDays, defaultDiscountPct, paymentTermDays) VALUES (?,?,?,?,?,?,?,?)`,
      [supplierId, d.name, d.phone, d.email ?? null, d.address, d.leadTimeDays, d.defaultDiscountPct ?? null, d.paymentTermDays ?? null],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'SUPPLIER', entityId: supplierId, newValue: d });
    return { supplierId };
  });
}

export async function updateSupplier(actor, supplierId, patch) {
  return withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Supplier WHERE supplierId = ? FOR UPDATE', [supplierId], conn);
    if (!cur) throw notFound('Không tìm thấy nhà cung cấp');
    const sets = [],
      params = [],
      oldValue = {},
      newValue = {};
    for (const k of ['name', 'phone', 'email', 'address', 'leadTimeDays', 'defaultDiscountPct', 'paymentTermDays', 'status']) {
      if (patch[k] === undefined || patch[k] === cur[k]) continue;
      sets.push(`${k} = ?`);
      params.push(patch[k]);
      oldValue[k] = cur[k];
      newValue[k] = patch[k];
    }
    if (!sets.length) return { supplierId, changed: false };
    await query(`UPDATE Supplier SET ${sets.join(', ')} WHERE supplierId = ?`, [...params, supplierId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'SUPPLIER', entityId: supplierId, oldValue, newValue });
    return { supplierId, changed: true };
  });
}

export async function removeSupplier(actor, supplierId) {
  return withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Supplier WHERE supplierId = ? FOR UPDATE', [supplierId], conn);
    if (!cur) throw notFound('Không tìm thấy nhà cung cấp');
    const [{ used }] = await query(
      `SELECT (SELECT COUNT(*) FROM ImportVoucher WHERE supplierId = ?)
            + (SELECT COUNT(*) FROM PurchaseOrder WHERE supplierId = ?)
            + (SELECT COUNT(*) FROM Inventory WHERE defaultSupplierId = ?)
            + (SELECT COUNT(*) FROM SupplierEdition WHERE supplierId = ?) AS used`,
      [supplierId, supplierId, supplierId, supplierId],
      conn,
    );
    if (used > 0) {
      await query(`UPDATE Supplier SET status = 'INACTIVE' WHERE supplierId = ?`, [supplierId], conn);
      await audit(conn, {
        actorId: actor.accountId,
        action: 'DEACTIVATE',
        entityType: 'SUPPLIER',
        entityId: supplierId,
        oldValue: { status: cur.status },
        newValue: { status: 'INACTIVE' },
      });
      return { deleted: false, status: 'INACTIVE' };
    }
    await query('DELETE FROM Supplier WHERE supplierId = ?', [supplierId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'DELETE', entityType: 'SUPPLIER', entityId: supplierId, oldValue: cur });
    return { deleted: true };
  });
}
