import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { resolveLines } from './lines.js';
import { reservationMap } from './reservation.js';
import { LOCATION_STATUS } from '../../constants.js';

const dup = (e, msg, code) => {
  if (e.code === 'ER_DUP_ENTRY') throw conflict(msg, code);
  throw e;
};

export async function createLocation(actor, d) {
  const locationId = uuid();
  try {
    await query('INSERT INTO Location (locationId, code, zone, shelf, bin) VALUES (?,?,?,?,?)', [
      locationId,
      d.code,
      d.zone ?? null,
      d.shelf ?? null,
      d.bin ?? null,
    ]);
  } catch (e) {
    dup(e, 'Mã vị trí đã tồn tại', 'LOCATION_CODE_EXISTS');
  }
  await audit(undefined, { actorId: actor.accountId, action: 'CREATE', entityType: 'LOCATION', entityId: locationId, newValue: d });
  return { locationId, ...d };
}

export async function updateLocation(actor, locationId, d) {
  return withTx(async (conn) => {
    const [loc] = await query('SELECT locationId FROM Location WHERE locationId = ? FOR UPDATE', [locationId], conn);
    if (!loc) throw notFound('Không tìm thấy vị trí');
    if (d.status === LOCATION_STATUS.INACTIVE) {
      const [{ n }] = await query('SELECT COUNT(*) AS n FROM LocationStock WHERE locationId = ?', [locationId], conn);
      if (n) throw conflict('Vị trí còn hàng, hãy chuyển hết hàng đi trước khi ngừng sử dụng', 'LOCATION_NOT_EMPTY');
    }
    const keys = Object.keys(d);
    try {
      await query(`UPDATE Location SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE locationId = ?`, [...keys.map((k) => d[k]), locationId], conn);
    } catch (e) {
      dup(e, 'Mã vị trí đã tồn tại', 'LOCATION_CODE_EXISTS');
    }
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'LOCATION', entityId: locationId, newValue: d });
    return { locationId, ...d };
  });
}

export async function resolveLocation(conn, { locationId, locationCode } = {}) {
  if (!locationId && !locationCode) return null;
  const [loc] = await query(`SELECT * FROM Location WHERE ${locationId ? 'locationId' : 'code'} = ?`, [locationId ?? locationCode], conn);
  if (!loc) throw notFound(`Không tìm thấy vị trí ${locationCode ?? locationId}`);
  if (loc.status !== LOCATION_STATUS.ACTIVE) throw unprocessable(`Vị trí ${loc.code} đã ngừng sử dụng`, 'LOCATION_INACTIVE');
  return loc;
}

const log = (conn, actor, m) =>
  query(
    `INSERT INTO LocationMove (moveId, editionId, moveType, fromLocationId, toLocationId, quantity, referenceType, referenceId, note, performedBy) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      uuid(),
      m.editionId,
      m.moveType,
      m.from ?? null,
      m.to ?? null,
      m.quantity,
      m.referenceType ?? null,
      m.referenceId ?? null,
      m.note ?? null,
      actor?.staffId ?? null,
    ],
    conn,
  );

async function unassignedOf(conn, editionId) {
  const [inv] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ? FOR UPDATE', [editionId], conn);
  if (!inv) throw notFound('Không tìm thấy ấn bản');
  const [{ placed }] = await query('SELECT COALESCE(SUM(qty), 0) AS placed FROM LocationStock WHERE editionId = ?', [editionId], conn);
  return inv.qtyOnHand - Number(placed);
}

const addTo = (conn, locationId, editionId, qty) =>
  query(
    'INSERT INTO LocationStock (locationId, editionId, qty) VALUES (?,?,?) ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty)',
    [locationId, editionId, qty],
    conn,
  );

async function removeFrom(conn, loc, editionId, qty) {
  const [row] = await query('SELECT qty FROM LocationStock WHERE locationId = ? AND editionId = ? FOR UPDATE', [loc.locationId, editionId], conn);
  if (!row || row.qty < qty)
    throw conflict(`Vị trí ${loc.code} chỉ có ${row?.qty ?? 0} cuốn`, 'INSUFFICIENT_LOCATION_STOCK', {
      location: loc.code,
      available: row?.qty ?? 0,
      requested: qty,
    });
  if (row.qty === qty) await query('DELETE FROM LocationStock WHERE locationId = ? AND editionId = ?', [loc.locationId, editionId], conn);
  else await query('UPDATE LocationStock SET qty = qty - ? WHERE locationId = ? AND editionId = ?', [qty, loc.locationId, editionId], conn);
}

export async function receiveInto(conn, actor, loc, { editionId, quantity, referenceType, referenceId }) {
  if (!loc || quantity <= 0) return;
  if ((await unassignedOf(conn, editionId)) < quantity) throw conflict('Số lượng xếp vượt phần tồn chưa có vị trí', 'EXCEEDS_UNASSIGNED');
  await addTo(conn, loc.locationId, editionId, quantity);
  await log(conn, actor, { editionId, moveType: 'RECEIVE', to: loc.locationId, quantity, referenceType, referenceId });
}

export async function pickFrom(conn, actor, loc, { editionId, quantity, referenceType, referenceId }) {
  if (!loc) return;
  await removeFrom(conn, loc, editionId, quantity);
  await log(conn, actor, { editionId, moveType: 'PICK', from: loc.locationId, quantity, referenceType, referenceId });
}

export async function assertNotReserved(conn, loc, { editionId, quantity, title }) {
  if (!loc) return;
  const [row] = await query('SELECT qty FROM LocationStock WHERE locationId = ? AND editionId = ?', [loc.locationId, editionId], conn);
  if (!row || row.qty < quantity) return;
  const reserved = (await reservationMap([editionId], conn)).get(editionId)?.byLocation.get(loc.locationId) ?? 0;
  const available = row.qty - reserved;
  if (available < quantity)
    throw conflict(`"${title}" ở vị trí ${loc.code} chỉ còn ${available} cuốn không bị giữ cho đơn hàng`, 'LOCATION_STOCK_RESERVED', {
      location: loc.code,
      qty: row.qty,
      reserved,
      available,
      requested: quantity,
    });
}

export async function transfer(actor, d) {
  return withTx(async (conn) => {
    const { resolved, errors } = await resolveLines(conn, [{ editionId: d.editionId, isbn: d.isbn, sku: d.sku, quantity: d.quantity }], {
      needCost: false,
      allowDiscontinued: true,
    });
    if (errors.length) throw unprocessable(errors[0].message, errors[0].code);
    const { editionId, title, isbn } = resolved[0];
    const from = await resolveLocation(conn, { locationId: d.fromLocationId, locationCode: d.fromLocationCode });
    const to = await resolveLocation(conn, { locationId: d.toLocationId, locationCode: d.toLocationCode });
    if (!from && !to) throw unprocessable('Cần vị trí nguồn hoặc vị trí đích', 'LOCATION_REQUIRED');
    if (from && to && from.locationId === to.locationId) throw unprocessable('Vị trí nguồn và đích trùng nhau', 'SAME_LOCATION');
    const moveType = !from ? 'PUTAWAY' : !to ? 'UNASSIGN' : 'TRANSFER';
    if (!from && (await unassignedOf(conn, editionId)) < d.quantity) {
      throw conflict(`"${title}" không đủ hàng chưa xếp vị trí`, 'EXCEEDS_UNASSIGNED', { isbn });
    }
    if (from) await removeFrom(conn, from, editionId, d.quantity);
    if (to) await addTo(conn, to.locationId, editionId, d.quantity);
    const moveId = uuid();
    await log(conn, actor, {
      editionId,
      moveType,
      from: from?.locationId,
      to: to?.locationId,
      quantity: d.quantity,
      note: d.note,
      referenceType: 'TRANSFER',
      referenceId: moveId,
    });
    await audit(conn, {
      actorId: actor.accountId,
      action: moveType,
      entityType: 'LOCATION_STOCK',
      entityId: editionId,
      newValue: { from: from?.code, to: to?.code, quantity: d.quantity },
      reason: d.note,
    });
    return { editionId, isbn, title, moveType, from: from?.code ?? null, to: to?.code ?? null, quantity: d.quantity };
  });
}
