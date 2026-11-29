import { query } from '../../db.js';

const DEFAULT_MM = { length: 240, width: 160, height: 20 };
const mmToCm = (mm) => Math.max(1, Math.ceil(mm / 10));

export function buildPackage(lines, packagingGram) {
  let weight = packagingGram,
    length = 0,
    width = 0,
    height = 0;
  for (const l of lines) {
    weight += l.weightGram * l.quantity;
    length = Math.max(length, l.lengthMm ?? DEFAULT_MM.length);
    width = Math.max(width, l.widthMm ?? DEFAULT_MM.width);
    height += (l.heightMm ?? DEFAULT_MM.height) * l.quantity;
  }
  return { weight, length: mmToCm(length), width: mmToCm(width), height: mmToCm(height) };
}

export async function loadPackageLines(items) {
  const rows = await query('SELECT editionId, weightGram, lengthMm, widthMm, heightMm FROM Edition WHERE editionId IN (?)', [items.map((i) => i.editionId)]);
  const by = new Map(rows.map((r) => [r.editionId, r]));
  return items.map((i) => ({ quantity: i.quantity, ...by.get(i.editionId) }));
}
