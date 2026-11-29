import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { uuid } from '../../utils/security.js';
import { notFound, unprocessable } from '../../utils/errors.js';
import { getBundle } from './bundle.query.js';
import { BUSINESS_STATUS } from '../../constants.js';

async function writeItems(conn, bundleId, items, bundlePrice) {
  const ids = items.map((i) => i.editionId);
  if (new Set(ids).size !== ids.length) throw unprocessable('Mỗi ấn bản chỉ xuất hiện một lần trong combo', 'BUNDLE_DUPLICATE_ITEM');
  const rows = await query(`SELECT editionId, listPrice, salePrice, businessStatus FROM Edition WHERE editionId IN (?)`, [ids], conn);
  if (rows.length !== ids.length || rows.some((r) => r.businessStatus !== BUSINESS_STATUS.ON_SALE))
    throw unprocessable('Có ấn bản không tồn tại hoặc không còn bán', 'BUNDLE_BAD_EDITION');
  const regular = items.reduce(
    (s, i) => s + Number(rows.find((r) => r.editionId === i.editionId).salePrice ?? rows.find((r) => r.editionId === i.editionId).listPrice) * i.quantity,
    0,
  );
  if (bundlePrice >= regular) throw unprocessable('Giá combo phải thấp hơn tổng giá lẻ hiện tại', 'BUNDLE_PRICE_TOO_HIGH', { regularPrice: regular });
  await query('DELETE FROM BundleItem WHERE bundleId = ?', [bundleId], conn);
  for (const i of items) await query('INSERT INTO BundleItem (bundleId, editionId, quantity) VALUES (?,?,?)', [bundleId, i.editionId, i.quantity], conn);
}

export async function createBundle(actor, d) {
  const bundleId = uuid();
  await withTx(async (conn) => {
    await query(
      'INSERT INTO Bundle (bundleId, name, description, bundlePrice, startAt, endAt, createdBy) VALUES (?,?,?,?,?,?,?)',
      [bundleId, d.name, d.description ?? null, d.bundlePrice, d.startAt ?? null, d.endAt ?? null, actor.staffId ?? null],
      conn,
    );
    await writeItems(conn, bundleId, d.items, d.bundlePrice);
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'BUNDLE', entityId: bundleId, newValue: d });
  });
  return getBundle(bundleId, { onlyLive: false });
}

export async function updateBundle(actor, bundleId, d) {
  await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Bundle WHERE bundleId = ? FOR UPDATE', [bundleId], conn);
    if (!cur) throw notFound('Combo không tồn tại', 'BUNDLE_NOT_FOUND');
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([k, v]) => k !== 'items' && v !== undefined)) };
    await query(
      'UPDATE Bundle SET name = ?, description = ?, bundlePrice = ?, startAt = ?, endAt = ?, status = ? WHERE bundleId = ?',
      [next.name, next.description, next.bundlePrice, next.startAt, next.endAt, next.status, bundleId],
      conn,
    );
    const items = d.items ?? (await query('SELECT editionId, quantity FROM BundleItem WHERE bundleId = ?', [bundleId], conn));
    if (d.items || d.bundlePrice !== undefined) await writeItems(conn, bundleId, items, Number(next.bundlePrice));
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'BUNDLE', entityId: bundleId, oldValue: cur, newValue: d });
  });
  return getBundle(bundleId, { onlyLive: false });
}

export async function removeBundle(actor, bundleId) {
  await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Bundle WHERE bundleId = ? FOR UPDATE', [bundleId], conn);
    if (!cur) throw notFound('Combo không tồn tại', 'BUNDLE_NOT_FOUND');
    await query('DELETE FROM Bundle WHERE bundleId = ?', [bundleId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'DELETE', entityType: 'BUNDLE', entityId: bundleId, oldValue: cur });
  });
  return { removed: true };
}
