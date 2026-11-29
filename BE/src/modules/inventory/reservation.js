import { query } from '../../db.js';

export function spreadReserved({ onHand, reserved, stock }) {
  const placed = stock.reduce((s, r) => s + r.qty, 0);
  const unassigned = onHand - placed;
  const unassignedReserved = Math.min(reserved, Math.max(unassigned, 0));
  let rest = reserved - unassignedReserved;
  const byLocation = new Map();
  const order = [...stock].sort((a, b) => a.qty - b.qty || (a.locationId < b.locationId ? -1 : a.locationId > b.locationId ? 1 : 0));
  for (const r of order) {
    const take = Math.min(r.qty, rest);
    byLocation.set(r.locationId, take);
    rest -= take;
  }
  return { unassigned, unassignedReserved, unassignedAvailable: unassigned - unassignedReserved, byLocation };
}

export async function reservationMap(editionIds, conn) {
  const out = new Map();
  if (!editionIds.length) return out;
  const inv = await query('SELECT editionId, qtyOnHand, qtyReserved FROM Inventory WHERE editionId IN (?)', [editionIds], conn);
  const rows = await query('SELECT editionId, locationId, qty FROM LocationStock WHERE editionId IN (?)', [editionIds], conn);
  const by = new Map();
  for (const r of rows) by.set(r.editionId, [...(by.get(r.editionId) ?? []), { locationId: r.locationId, qty: r.qty }]);
  for (const i of inv) out.set(i.editionId, spreadReserved({ onHand: i.qtyOnHand, reserved: i.qtyReserved, stock: by.get(i.editionId) ?? [] }));
  return out;
}
