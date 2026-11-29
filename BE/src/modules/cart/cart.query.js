import { pool, query } from '../../db.js';
import { BUSINESS_STATUS } from '../../constants.js';
import { getInt } from '../../lib/params.js';
import { applyBundles, loadLiveBundles } from '../bundle/index.js';
import { AVAILABLE_SQL, COVER_SQL } from '../../utils/sql.js';

export const ownerWhere = (o) => (o.customerId ? ['ci.customerId = ?', o.customerId] : ['ci.sessionId = ?', o.sessionId]);

export async function getCart(owner, conn = pool, liveBundles) {
  const [cond, val] = ownerWhere(owner);
  const rows = await query(
    `SELECT ci.editionId, ci.quantity, ci.priceAtAdd, e.isbn, e.format, e.listPrice, e.salePrice, e.businessStatus,
            ${COVER_SQL} AS coverImageUrl, w.workId, w.title, ${AVAILABLE_SQL} AS qtyAvailable
       FROM CartItem ci
       JOIN Edition e ON e.editionId = ci.editionId
       JOIN Work w ON w.workId = e.workId
       LEFT JOIN Inventory i ON i.editionId = e.editionId
      WHERE ${cond} ORDER BY ci.addedAt`,
    [val],
    conn,
  );

  const maxPerLine = await getInt('CART_MAX_QTY_PER_LINE');
  let subtotal = 0;
  const items = rows.map((r) => {
    const price = r.salePrice ?? r.listPrice;
    const issues = [];
    if (r.businessStatus !== BUSINESS_STATUS.ON_SALE) issues.push({ code: 'UNAVAILABLE', message: 'Sách không còn bán' });
    else if (r.qtyAvailable <= 0) issues.push({ code: 'OUT_OF_STOCK', message: 'Sách đã hết hàng' });
    else if (r.quantity > r.qtyAvailable) issues.push({ code: 'INSUFFICIENT_STOCK', message: `Chỉ còn ${r.qtyAvailable} cuốn`, available: r.qtyAvailable });
    if (r.priceAtAdd != null && r.priceAtAdd !== price)
      issues.push({ code: 'PRICE_CHANGED', message: 'Giá đã thay đổi', oldPrice: r.priceAtAdd, newPrice: price });
    const purchasable = !issues.some((x) => ['UNAVAILABLE', 'OUT_OF_STOCK', 'INSUFFICIENT_STOCK'].includes(x.code));
    const lineTotal = price * r.quantity;
    if (purchasable) subtotal += lineTotal;
    return {
      editionId: r.editionId,
      workId: r.workId,
      title: r.title,
      isbn: r.isbn,
      format: r.format,
      coverImageUrl: r.coverImageUrl,
      quantity: r.quantity,
      maxQty: Math.max(0, Math.min(maxPerLine, r.qtyAvailable)),
      unitPrice: price,
      listPrice: r.listPrice,
      lineTotal,
      purchasable,
      issues,
    };
  });
  const combo = applyBundles(
    items.filter((i) => i.purchasable).map((i) => ({ editionId: i.editionId, quantity: i.quantity, unitPrice: i.unitPrice })),
    liveBundles ?? (await loadLiveBundles(conn)),
  );
  return { items, subtotal, itemCount: items.reduce((s, i) => s + i.quantity, 0), combos: combo.applied, comboAmount: combo.amount };
}
