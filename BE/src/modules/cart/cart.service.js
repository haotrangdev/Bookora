import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { getInt } from '../../lib/params.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { getCart, ownerWhere } from './cart.query.js';
import { BUSINESS_STATUS } from '../../constants.js';
import { getBundle } from '../bundle/index.js';
import { AVAILABLE_SQL } from '../../utils/sql.js';

async function loadEdition(conn, editionId) {
  const [e] = await query(
    `SELECT e.editionId, e.businessStatus, e.listPrice, e.salePrice, COALESCE(i.qtyAvailable,0) AS qtyAvailable
       FROM Edition e LEFT JOIN Inventory i ON i.editionId = e.editionId WHERE e.editionId = ?`,
    [editionId],
    conn,
  );
  if (!e || e.businessStatus !== BUSINESS_STATUS.ON_SALE) throw notFound('Ấn bản không còn được bán', 'EDITION_NOT_AVAILABLE');
  return e;
}

const lockOwner = (conn, o) => o.customerId && query('SELECT 1 FROM Customer WHERE customerId = ? FOR UPDATE', [o.customerId], conn);

async function setQuantity(conn, owner, edition, quantity) {
  await query(
    `INSERT INTO CartItem (cartItemId, customerId, sessionId, editionId, quantity, priceAtAdd) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE quantity = VALUES(quantity), priceAtAdd = VALUES(priceAtAdd), remindedAt = NULL`,
    [uuid(), owner.customerId ?? null, owner.customerId ? null : owner.sessionId, edition.editionId, quantity, edition.salePrice ?? edition.listPrice],
    conn,
  );
}

export async function addItem(owner, editionId, qty) {
  const max = await getInt('CART_MAX_QTY_PER_LINE');
  await withTx(async (conn) => {
    const edition = await loadEdition(conn, editionId);
    const [cond, val] = ownerWhere(owner);
    await lockOwner(conn, owner);
    const [cur] = await query(`SELECT quantity FROM CartItem ci WHERE ${cond} AND ci.editionId = ?`, [val, editionId], conn);
    const next = (cur?.quantity ?? 0) + qty;
    if (next > max) throw unprocessable(`Mỗi ấn bản tối đa ${max} cuốn trong giỏ`, 'CART_LINE_LIMIT', { max, current: cur?.quantity ?? 0 });
    if (next > edition.qtyAvailable)
      throw conflict(`Chỉ còn ${edition.qtyAvailable} cuốn trong kho`, 'INSUFFICIENT_STOCK', { available: edition.qtyAvailable });
    await setQuantity(conn, owner, edition, next);
  });
  return getCart(owner);
}

export async function addBundle(owner, bundleId, sets) {
  const b = await getBundle(bundleId);
  if (!b.inStock || sets > b.maxSets) throw conflict(`Combo chỉ còn ${b.maxSets} bộ`, 'INSUFFICIENT_STOCK', { available: b.maxSets });
  for (const i of b.items) await addItem(owner, i.editionId, i.quantity * sets);
  return getCart(owner);
}

export async function updateItem(owner, editionId, qty) {
  const max = await getInt('CART_MAX_QTY_PER_LINE');
  await withTx(async (conn) => {
    const edition = await loadEdition(conn, editionId);
    const [cond, val] = ownerWhere(owner);
    await lockOwner(conn, owner);
    const [cur] = await query(`SELECT quantity FROM CartItem ci WHERE ${cond} AND ci.editionId = ?`, [val, editionId], conn);
    if (!cur) throw notFound('Ấn bản không có trong giỏ', 'NOT_IN_CART');
    const allowed = Math.min(max, edition.qtyAvailable);
    if (qty > allowed) throw unprocessable(`Số lượng tối đa có thể đặt là ${allowed}`, 'QUANTITY_EXCEEDED', { allowed, kept: cur.quantity });
    await setQuantity(conn, owner, edition, qty);
  });
  return getCart(owner);
}

export async function removeItem(owner, editionId) {
  const [cond, val] = ownerWhere(owner);
  await query(`DELETE ci FROM CartItem ci WHERE ${cond} AND ci.editionId = ?`, [val, editionId]);
  return getCart(owner);
}

export async function reorder(customerId, orderId) {
  const items = await query(
    `SELECT oi.editionId, oi.quantity, w.title FROM OrderItem oi JOIN Orders o ON o.orderId = oi.orderId
       JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
      WHERE oi.orderId = ? AND o.customerId = ?`,
    [orderId, customerId],
  );
  if (!items.length) throw notFound('Không tìm thấy đơn hàng hoặc đơn không có sách giấy', 'ORDER_NOT_FOUND');
  const max = await getInt('CART_MAX_QTY_PER_LINE');
  const added = [];
  const skipped = [];
  for (const i of items) {
    const [stock] = await query(
      `SELECT e.businessStatus, ${AVAILABLE_SQL} AS available FROM Edition e LEFT JOIN Inventory i ON i.editionId = e.editionId WHERE e.editionId = ?`,
      [i.editionId],
    );
    const [inCart] = await query('SELECT quantity FROM CartItem WHERE customerId = ? AND editionId = ?', [customerId, i.editionId]);
    const room = Math.min(max - (inCart?.quantity ?? 0), stock.available - (inCart?.quantity ?? 0));
    const qty = Math.min(i.quantity, room);
    if (stock.businessStatus !== BUSINESS_STATUS.ON_SALE || qty <= 0) {
      skipped.push({ editionId: i.editionId, title: i.title, reason: stock.businessStatus !== BUSINESS_STATUS.ON_SALE ? 'UNAVAILABLE' : 'OUT_OF_STOCK' });
      continue;
    }
    await addItem({ customerId }, i.editionId, qty);
    added.push({ editionId: i.editionId, title: i.title, quantity: qty, requested: i.quantity });
  }
  return { added, skipped, cart: await getCart({ customerId }) };
}

export async function mergeGuestCart(conn, sessionId, customerId) {
  if (!sessionId || !customerId) return;
  const max = await getInt('CART_MAX_QTY_PER_LINE');
  const guestRows = await query('SELECT editionId, quantity, priceAtAdd FROM CartItem WHERE sessionId = ? FOR UPDATE', [sessionId], conn);
  for (const g of guestRows) {
    await query(
      `INSERT INTO CartItem (cartItemId, customerId, sessionId, editionId, quantity, priceAtAdd) VALUES (?,?,NULL,?,LEAST(?,?),?)
       ON DUPLICATE KEY UPDATE quantity = LEAST(quantity + VALUES(quantity), ?)`,
      [uuid(), customerId, g.editionId, g.quantity, max, g.priceAtAdd, max],
      conn,
    );
  }
  await query('DELETE FROM CartItem WHERE sessionId = ?', [sessionId], conn);
}
