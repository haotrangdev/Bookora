import { query } from '../../db.js';
import { escapeLike, isbnQuery, nameLike } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';
import { normalizeSku } from '../../utils/text.js';
import { reservationMap, spreadReserved } from './reservation.js';

const SORT = { code: 'l.code', zone: 'l.zone', totalQty: 'totalQty', skuCount: 'skuCount' };

export const listZones = () => query('SELECT DISTINCT zone FROM Location WHERE zone IS NOT NULL ORDER BY zone').then((r) => r.map((x) => x.zone));

export async function listLocations({ q, zone, status, hasStock, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push('(l.code LIKE ? OR l.zone LIKE ? OR l.shelf LIKE ? OR l.bin LIKE ?)');
    params.push(like, like, like, like);
  }
  if (zone) (where.push('l.zone = ?'), params.push(zone));
  if (status) (where.push('l.status = ?'), params.push(status));
  if (hasStock !== undefined) where.push(`${hasStock ? '' : 'NOT '}EXISTS (SELECT 1 FROM LocationStock s WHERE s.locationId = l.locationId)`);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM Location l ${w}`, params);
  const items = await query(
    `SELECT l.locationId, l.code, l.zone, l.shelf, l.bin, l.status,
            (SELECT COUNT(*) FROM LocationStock s WHERE s.locationId = l.locationId) AS skuCount,
            (SELECT COALESCE(SUM(s.qty), 0) FROM LocationStock s WHERE s.locationId = l.locationId) AS totalQty
       FROM Location l ${w}
      ORDER BY ${sortBy(SORT, sort, 'l.code')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(
    items.map((r) => ({ ...r, skuCount: Number(r.skuCount), totalQty: Number(r.totalQty) })),
    total,
    page,
    pageSize,
  );
}

export async function getLocation(locationId) {
  const [r] = await query('SELECT * FROM Location WHERE locationId = ?', [locationId]);
  if (!r) throw notFound('Không tìm thấy vị trí');
  return r;
}

export async function listLocationStock({ q, isbn, sku, editionId, locationId, zone, page, pageSize = PAGE_SIZE.DEFAULT }) {
  const where = [],
    params = [];
  if (q) {
    const n = nameLike(['w.title'], q);
    const code = isbnQuery(q);
    where.push(`(${n.sql} OR e.isbn LIKE ? OR e.sku LIKE ? OR l.code LIKE ?${code?.as13 ? ' OR e.isbn = ?' : ''})`);
    params.push(...n.params, `%${code ? code.like : escapeLike(q)}%`, `%${escapeLike(q)}%`, `%${escapeLike(q)}%`, ...(code?.as13 ? [code.as13] : []));
  }
  for (const [col, v] of [
    ['e.isbn', isbn],
    ['e.sku', sku && normalizeSku(sku)],
    ['s.editionId', editionId],
    ['s.locationId', locationId],
    ['l.zone', zone],
  ])
    if (v) (where.push(`${col} = ?`), params.push(v));
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM LocationStock s JOIN Location l ON l.locationId = s.locationId JOIN Edition e ON e.editionId = s.editionId JOIN Work w ON w.workId = e.workId`;
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${from} ${w}`, params);
  const items = await query(
    `SELECT s.locationId, l.code AS locationCode, l.zone, s.editionId, e.sku, e.isbn, w.title, s.qty ${from} ${w} ORDER BY l.code, w.title LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  const held = await reservationMap([...new Set(items.map((r) => r.editionId))]);
  return paged(
    items.map((r) => {
      const qtyReserved = held.get(r.editionId)?.byLocation.get(r.locationId) ?? 0;
      return { ...r, qtyReserved, qtyAvailable: r.qty - qtyReserved };
    }),
    total,
    page,
    pageSize,
  );
}

export async function editionLocations(editionId) {
  const locations = await query(
    `SELECT s.locationId, l.code, l.zone, s.qty
       FROM LocationStock s JOIN Location l ON l.locationId = s.locationId
      WHERE s.editionId = ? ORDER BY s.qty DESC, l.code`,
    [editionId],
  );
  const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ?', [editionId]);
  if (!inv) throw notFound('Không tìm thấy ấn bản');
  const placed = locations.reduce((s, r) => s + r.qty, 0);
  const held = spreadReserved({ onHand: inv.qtyOnHand, reserved: inv.qtyReserved, stock: locations });
  return {
    locations: locations.map((l) => {
      const qtyReserved = held.byLocation.get(l.locationId) ?? 0;
      return { ...l, qtyReserved, qtyAvailable: l.qty - qtyReserved };
    }),
    placed,
    unassigned: held.unassigned,
    unassignedReserved: held.unassignedReserved,
    unassignedAvailable: held.unassignedAvailable,
  };
}

export async function listLocationMoves({ editionId, locationId, page, pageSize = PAGE_SIZE.DEFAULT }) {
  const where = [],
    params = [];
  if (editionId) (where.push('m.editionId = ?'), params.push(editionId));
  if (locationId) (where.push('(m.fromLocationId = ? OR m.toLocationId = ?)'), params.push(locationId, locationId));
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM LocationMove m ${w}`, params);
  const items = await query(
    `SELECT m.moveId, m.moveType, m.quantity, m.note, m.referenceType, m.referenceId, m.createdAt, e.isbn, wk.title, lf.code AS fromCode, lt.code AS toCode, st.fullName AS performedByName
       FROM LocationMove m JOIN Edition e ON e.editionId = m.editionId JOIN Work wk ON wk.workId = e.workId
       LEFT JOIN Location lf ON lf.locationId = m.fromLocationId LEFT JOIN Location lt ON lt.locationId = m.toLocationId LEFT JOIN Staff st ON st.staffId = m.performedBy
      ${w} ORDER BY m.createdAt DESC, m.moveId LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items, total, page, pageSize);
}
