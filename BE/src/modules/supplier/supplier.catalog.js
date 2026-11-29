import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { agreedCost } from '../inventory/index.js';

const num = (v) => (v == null ? undefined : Number(v));

const withCost = (r) => {
  const p = { unitCost: num(r.unitCost), discountPct: num(r.discountPct), defaultDiscountPct: num(r.defaultDiscountPct) };
  const cost = agreedCost(Number(r.listPrice), p);
  return {
    editionId: r.editionId,
    supplierId: r.supplierId,
    isbn: r.isbn,
    title: r.title,
    supplierName: r.supplierName,
    listPrice: Number(r.listPrice),
    discountPct: r.discountPct == null ? null : Number(r.discountPct),
    unitCost: r.unitCost == null ? null : Number(r.unitCost),
    agreedCost: Number.isFinite(cost) ? cost : null,
    leadTimeDays: r.leadTimeDays,
    status: r.status,
  };
};

export async function listBySupplier(supplierId, page) {
  const [s] = await query('SELECT supplierId FROM Supplier WHERE supplierId = ?', [supplierId]);
  if (!s) throw notFound('Không tìm thấy nhà cung cấp');
  const [{ total }] = await query('SELECT COUNT(*) AS total FROM SupplierEdition WHERE supplierId = ?', [supplierId]);
  const rows = await query(
    `SELECT se.supplierId, se.editionId, se.unitCost, se.discountPct, s.defaultDiscountPct, e.isbn, e.listPrice, w.title
       FROM SupplierEdition se JOIN Supplier s ON s.supplierId = se.supplierId
       JOIN Edition e ON e.editionId = se.editionId JOIN Work w ON w.workId = e.workId
      WHERE se.supplierId = ? ORDER BY w.title LIMIT ? OFFSET ?`,
    [supplierId, ...limitOffset(page, PAGE_SIZE.DEFAULT)],
  );
  return paged(rows.map(withCost), total, page, PAGE_SIZE.DEFAULT);
}

export async function listByEdition(editionId) {
  const [e] = await query('SELECT editionId FROM Edition WHERE editionId = ?', [editionId]);
  if (!e) throw notFound('Không tìm thấy ấn bản');
  const rows = await query(
    `SELECT se.supplierId, se.editionId, se.unitCost, se.discountPct, s.defaultDiscountPct, s.name AS supplierName, s.leadTimeDays, s.status,
            e.isbn, e.listPrice, w.title
       FROM SupplierEdition se JOIN Supplier s ON s.supplierId = se.supplierId
       JOIN Edition e ON e.editionId = se.editionId JOIN Work w ON w.workId = e.workId
      WHERE se.editionId = ?`,
    [editionId],
  );
  return rows.map(withCost).sort((a, b) => (a.agreedCost ?? Infinity) - (b.agreedCost ?? Infinity));
}

export async function upsert(actor, supplierId, editionId, d) {
  return withTx(async (conn) => {
    const [s] = await query('SELECT supplierId FROM Supplier WHERE supplierId = ? FOR SHARE', [supplierId], conn);
    if (!s) throw notFound('Không tìm thấy nhà cung cấp');
    const [e] = await query('SELECT editionId FROM Edition WHERE editionId = ?', [editionId], conn);
    if (!e) throw notFound('Không tìm thấy ấn bản');
    const [cur] = await query(
      'SELECT discountPct, unitCost FROM SupplierEdition WHERE supplierId = ? AND editionId = ? FOR UPDATE',
      [supplierId, editionId],
      conn,
    );
    const next = {
      discountPct: d.discountPct === undefined ? (cur?.discountPct ?? null) : d.discountPct,
      unitCost: d.unitCost === undefined ? (cur?.unitCost ?? null) : d.unitCost,
    };
    await query(
      `INSERT INTO SupplierEdition (supplierId, editionId, discountPct, unitCost) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE discountPct = VALUES(discountPct), unitCost = VALUES(unitCost)`,
      [supplierId, editionId, next.discountPct, next.unitCost],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: cur ? 'UPDATE' : 'CREATE',
      entityType: 'SUPPLIER_EDITION',
      entityId: editionId,
      oldValue: cur ? { supplierId, ...cur } : null,
      newValue: { supplierId, ...next },
    });
    return { supplierId, editionId, ...next };
  });
}

export async function remove(actor, supplierId, editionId) {
  return withTx(async (conn) => {
    const [cur] = await query(
      'SELECT discountPct, unitCost FROM SupplierEdition WHERE supplierId = ? AND editionId = ? FOR UPDATE',
      [supplierId, editionId],
      conn,
    );
    if (!cur) throw notFound('NCC chưa cung cấp ấn bản này');
    await query('DELETE FROM SupplierEdition WHERE supplierId = ? AND editionId = ?', [supplierId, editionId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'DELETE', entityType: 'SUPPLIER_EDITION', entityId: editionId, oldValue: { supplierId, ...cur } });
    return { deleted: true };
  });
}
