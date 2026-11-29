import { query } from '../../db.js';
import { normalizeIsbn, normalizeSku } from '../../utils/text.js';
import { toCents } from '../../utils/format.js';
import { BUSINESS_STATUS } from '../../constants.js';
import { supplierPriceMap } from './supplierPrice.js';

export const costFromDiscount = (listPrice, discountPercent) =>
  discountPercent >= 0 && discountPercent <= 100 && Number(listPrice) > 0 ? Math.round((Number(listPrice) * (100 - discountPercent)) / 100) : NaN;

export const agreedCost = (listPrice, p) => (p?.unitCost != null ? p.unitCost : costFromDiscount(listPrice, p?.discountPct ?? p?.defaultDiscountPct));

export const money = (cents) => (cents / 100).toFixed(2);

export async function resolveLines(conn, lines, { needCost = true, allowDiscontinued = false, supplierId = null } = {}) {
  const ids = [...new Set(lines.map((l) => l.editionId).filter(Boolean))];
  const skus = [...new Set(lines.filter((l) => !l.editionId && l.sku).map((l) => normalizeSku(l.sku)))];
  const isbns = [...new Set(lines.filter((l) => !l.editionId && !l.sku && l.isbn).map((l) => normalizeIsbn(l.isbn)))];
  const found = [];
  for (const [col, vals] of [
    ['editionId', ids],
    ['sku', skus],
    ['isbn', isbns],
  ])
    if (vals.length)
      found.push(
        ...(await query(
          `SELECT e.editionId, e.sku, e.isbn, e.format, e.businessStatus, e.listPrice, w.title FROM Edition e JOIN Work w ON w.workId = e.workId WHERE e.${col} IN (?)`,
          [vals],
          conn,
        )),
      );
  const byId = new Map(found.map((e) => [e.editionId, e]));
  const bySku = new Map(found.map((e) => [e.sku, e]));
  const byIsbn = new Map(found.map((e) => [e.isbn, e]));
  const prices = needCost && supplierId ? await supplierPriceMap(conn, supplierId, [...byId.keys()]) : new Map();

  const resolved = [],
    errors = [],
    seen = new Set();
  lines.forEach((l, idx) => {
    const row = idx + 1;
    const ed = l.editionId ? byId.get(l.editionId) : l.sku ? bySku.get(normalizeSku(l.sku)) : byIsbn.get(normalizeIsbn(l.isbn || ''));
    if (!ed) return errors.push({ row, code: 'EDITION_NOT_FOUND', message: `Không tìm thấy ấn bản (${l.editionId || l.sku || l.isbn})` });
    if (ed.businessStatus === BUSINESS_STATUS.DISCONTINUED && !allowDiscontinued)
      return errors.push({ row, code: 'EDITION_DISCONTINUED', message: `"${ed.title}" đã ngừng kinh doanh, không thể chọn trong phiếu nhập mới` });
    if (seen.has(ed.editionId)) return errors.push({ row, code: 'DUPLICATE_LINE', message: `"${ed.title}" bị trùng trong phiếu` });
    const unitCost =
      l.unitCost ?? (l.discountPercent !== undefined ? costFromDiscount(ed.listPrice, l.discountPercent) : agreedCost(ed.listPrice, prices.get(ed.editionId)));
    if (needCost && !(unitCost >= 0))
      return errors.push({
        row,
        code: 'INVALID_COST',
        message: 'Giá nhập không hợp lệ (thiếu unitCost/discountPercent và NCC chưa có giá hoặc chiết khấu mặc định)',
      });
    seen.add(ed.editionId);
    resolved.push({
      editionId: ed.editionId,
      sku: ed.sku,
      isbn: ed.isbn,
      title: ed.title,
      listPrice: Number(ed.listPrice),
      quantity: l.quantity,
      unitCost: needCost ? toCents(unitCost) / 100 : undefined,
    });
  });
  return { resolved, errors };
}
