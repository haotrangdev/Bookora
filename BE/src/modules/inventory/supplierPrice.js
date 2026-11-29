import { query } from '../../db.js';

export async function supplierPriceMap(conn, supplierId, editionIds) {
  if (!editionIds.length) return new Map();
  const rows = await query(
    `SELECT se.editionId, se.unitCost, se.discountPct, s.defaultDiscountPct
       FROM Supplier s LEFT JOIN SupplierEdition se ON se.supplierId = s.supplierId AND se.editionId IN (?)
      WHERE s.supplierId = ?`,
    [editionIds, supplierId],
    conn,
  );
  const base = rows[0]?.defaultDiscountPct;
  const map = new Map(editionIds.map((id) => [id, { defaultDiscountPct: base == null ? undefined : Number(base) }]));
  for (const r of rows)
    if (r.editionId)
      map.set(r.editionId, {
        unitCost: r.unitCost == null ? undefined : Number(r.unitCost),
        discountPct: r.discountPct == null ? undefined : Number(r.discountPct),
        defaultDiscountPct: base == null ? undefined : Number(base),
      });
  return map;
}
