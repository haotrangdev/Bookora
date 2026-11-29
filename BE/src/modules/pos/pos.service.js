import { assertPromotionQuota } from '../promotion/index.js';
import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { uuid, randomOrderCode } from '../../utils/security.js';
import { normalizeIsbn } from '../../utils/text.js';
import { SALE_STATUS, SHIFT_STATUS, BUSINESS_STATUS, SALE_PAYMENT_MIXED, ROLE, MOVEMENT_TYPE, MOVEMENT_REF } from '../../constants.js';
import { moveOnHand } from '../inventory/index.js';
import { getSale } from './pos.query.js';
import { requireOpenShift } from './pos.shift.js';
import { incoming } from './pos.query.js';
import { getInt } from '../../lib/params.js';
import { applyBundles, loadLiveBundles } from '../bundle/index.js';
import { isoDateVN } from '../../utils/date.js';
import { PRICE_SQL } from '../../utils/sql.js';

export async function discountPolicy(actor) {
  return { maxPercent: await getInt('POS_DISCOUNT_MAX_PERCENT'), unlimited: actor.role === ROLE.ADMIN };
}

async function manualDiscountOf(actor, discount, base) {
  if (!discount?.amount) return 0;
  if (!actor.perms.has('pos.discount')) throw forbidden('Bạn không có quyền giảm giá tay', 'PERMISSION_DENIED');
  const max = await getInt('POS_DISCOUNT_MAX_PERCENT');
  if (!(max > 0)) throw unprocessable('Giảm giá tay đang tắt', 'MANUAL_DISCOUNT_DISABLED');
  const cap = Math.floor((base * max) / 100);
  if (discount.amount > base || (actor.role !== ROLE.ADMIN && discount.amount > cap))
    throw unprocessable(`Giảm tay tối đa ${max}% (${cap}đ)`, 'DISCOUNT_OVER_LIMIT', { max, cap });
  return discount.amount;
}

function splitPayments(paymentMethod, payments, total) {
  const rows = payments ?? [{ method: paymentMethod, amount: total }];
  if (rows.reduce((n, p) => n + p.amount, 0) !== total) throw unprocessable('Tổng các khoản thanh toán phải bằng tổng hóa đơn', 'PAYMENT_MISMATCH', { total });
  return { method: rows.length > 1 ? SALE_PAYMENT_MIXED : rows[0].method, rows: rows.filter((p) => p.amount > 0) };
}

async function loadQuote(conn, quotationId, discount) {
  const [q] = await query('SELECT *, validUntil < ? AS expired FROM Quotation WHERE quotationId = ? FOR UPDATE', [isoDateVN(), quotationId], conn);
  if (!q) throw notFound('Không tìm thấy báo giá');
  if (q.status !== 'ACCEPTED') throw conflict('Chỉ lập hóa đơn từ báo giá đã được chấp nhận', 'QUOTE_NOT_ACCEPTED');
  if (q.convertedSaleId) throw conflict('Báo giá đã được lập hóa đơn', 'QUOTE_ALREADY_CONVERTED');
  if (q.expired) throw conflict('Báo giá đã quá hạn hiệu lực', 'QUOTE_EXPIRED');
  if (discount) throw unprocessable('Hóa đơn theo báo giá không giảm giá tay thêm', 'QUOTE_NO_DISCOUNT');
  const lines = await query('SELECT editionId, quantity, unitPrice FROM QuotationLine WHERE quotationId = ?', [quotationId], conn);
  return { q, lines };
}

async function prepareSale(conn, { quotationId, discount, lines, customerId }) {
  const quote = quotationId ? await loadQuote(conn, quotationId, discount) : null;
  const customer = customerId ?? quote?.q.customerId ?? undefined;
  if (customer && !(await query('SELECT 1 FROM Customer WHERE customerId = ?', [customer], conn)).length) throw notFound('Không tìm thấy khách hàng');
  return { quote, customerId: customer, lines: quote ? quote.lines.map((l) => ({ editionId: l.editionId, quantity: l.quantity })) : lines };
}

async function resolveItems(conn, lines, quote) {
  const merged = new Map();
  for (const l of lines) {
    const key = l.editionId ?? normalizeIsbn(l.isbn);
    merged.set(key, (merged.get(key) ?? 0) + l.quantity);
  }
  const keys = [...merged.keys()];
  const eds = await query(
    `SELECT e.editionId, e.isbn, e.format, e.businessStatus, e.costPrice, e.vatRate, ${PRICE_SQL} AS price, IF(e.salePrice IS NULL, NULL, e.salePromotionId) AS promotionId, w.title
       FROM Edition e JOIN Work w ON w.workId = e.workId WHERE e.editionId IN (?) OR e.isbn IN (?)`,
    [keys, keys],
    conn,
  );
  const quoted = new Map((quote?.lines ?? []).map((l) => [l.editionId, Number(l.unitPrice)]));
  const items = new Map();
  for (const [key, quantity] of merged) {
    const e = eds.find((x) => x.editionId === key || x.isbn === key);
    if (!e) throw unprocessable(`Không tìm thấy sách (${key})`, 'EDITION_NOT_FOUND');
    if (e.businessStatus !== BUSINESS_STATUS.ON_SALE) throw unprocessable(`"${e.title}" hiện không được bán`, 'EDITION_NOT_AVAILABLE');
    const price = quoted.get(e.editionId) ?? e.price;
    const prev = items.get(e.editionId);
    items.set(e.editionId, { ...e, price, promotionId: quoted.has(e.editionId) ? null : e.promotionId, quantity: (prev?.quantity ?? 0) + quantity });
  }
  return [...items.values()].sort((a, b) => a.editionId.localeCompare(b.editionId));
}

async function assertStockAvailable(conn, items) {
  for (const it of items) {
    const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ? FOR UPDATE', [it.editionId], conn);
    const available = inv ? inv.qtyOnHand - inv.qtyReserved : 0;
    if (it.quantity > available)
      throw conflict(`"${it.title}" chỉ còn ${available} cuốn khả dụng`, 'INSUFFICIENT_STOCK', {
        editionId: it.editionId,
        available,
        incoming: await incoming(it.editionId, conn),
      });
  }
}

async function priceSale(conn, actor, items, { quote, discount, paymentMethod, payments }) {
  const priced = items.map((it) => ({ editionId: it.editionId, quantity: it.quantity, unitPrice: Number(it.price) }));
  if (!quote) await assertPromotionQuota(conn, priced);
  const gross = items.reduce((n, it) => n + it.price * it.quantity, 0);
  const combo = quote ? { amount: 0, applied: [] } : applyBundles(priced, await loadLiveBundles(conn));
  const manual = await manualDiscountOf(actor, discount, gross - combo.amount);
  const total = gross - combo.amount - manual;
  return { combo, manual, total, pay: splitPayments(paymentMethod, payments, total) };
}

async function insertSale(conn, actor, shift, { saleId, customerId, items, quote, note, discount, price }) {
  const { combo, manual, total, pay } = price;
  const saleCode = 'BL' + randomOrderCode().slice(2);
  await query(
    'INSERT INTO PosSale (saleId, saleCode, customerId, staffId, shiftId, paymentMethod, totalAmount, discountAmount, manualDiscount, discountReason, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [
      saleId,
      saleCode,
      customerId ?? null,
      actor.staffId,
      shift.shiftId,
      pay.method,
      total,
      combo.amount + manual,
      manual,
      manual ? discount.reason : null,
      note ?? null,
    ],
    conn,
  );
  if (quote) await query('UPDATE Quotation SET convertedSaleId = ? WHERE quotationId = ?', [saleId, quote.q.quotationId], conn);
  if (pay.rows.length) await query('INSERT INTO PosSalePayment (saleId, method, amount) VALUES ?', [pay.rows.map((p) => [saleId, p.method, p.amount])], conn);
  await query(
    'INSERT INTO PosSaleItem (saleItemId, saleId, editionId, quantity, unitPrice, costPrice, lineTotal, vatRate, promotionId) VALUES ?',
    [items.map((it) => [uuid(), saleId, it.editionId, it.quantity, it.price, it.costPrice, it.price * it.quantity, it.vatRate, it.promotionId])],
    conn,
  );
  return saleCode;
}

export async function createSale(actor, input) {
  return withTx(async (conn) => {
    const shift = await requireOpenShift(actor, conn);
    const { quote, customerId, lines } = await prepareSale(conn, input);
    const items = await resolveItems(conn, lines, quote);
    await assertStockAvailable(conn, items);
    const price = await priceSale(conn, actor, items, { quote, ...input });
    const saleId = uuid();
    const saleCode = await insertSale(conn, actor, shift, { saleId, customerId, items, quote, note: input.note, discount: input.discount, price });
    for (const it of items)
      await moveOnHand(conn, {
        editionId: it.editionId,
        delta: -it.quantity,
        type: MOVEMENT_TYPE.SALE,
        refType: MOVEMENT_REF.POS_SALE,
        refId: saleId,
        reason: 'Bán tại quầy',
        actor,
      });
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'POS_SALE',
      entityId: saleId,
      newValue: {
        saleCode,
        total: price.total,
        paymentMethod: price.pay.method,
        payments: price.pay.rows,
        manualDiscount: price.manual,
        discountReason: input.discount?.reason,
        combos: price.combo.applied,
        quotationId: input.quotationId,
      },
    });
    return getSale(saleId, conn);
  });
}

export async function voidSale(actor, saleId, reason) {
  return withTx(async (conn) => {
    const [s] = await query('SELECT * FROM PosSale WHERE saleId = ? FOR UPDATE', [saleId], conn);
    if (!s) throw notFound('Không tìm thấy hóa đơn');
    if (s.status === SALE_STATUS.VOIDED) throw conflict('Hóa đơn đã được hủy', 'SALE_ALREADY_VOIDED');
    const [{ returned }] = await query('SELECT COUNT(*) AS returned FROM PosSaleReturn WHERE saleId = ?', [saleId], conn);
    if (returned > 0) throw conflict('Hóa đơn đã có trả hàng một phần, hãy trả nốt các cuốn còn lại thay vì hủy', 'SALE_HAS_RETURNS');
    const [shift] = await query('SELECT status FROM PosShift WHERE shiftId = ? FOR SHARE', [s.shiftId], conn);
    let voidShiftId = s.shiftId;
    if (shift.status !== SHIFT_STATUS.OPEN) {
      const days = await getInt('POS_REFUND_DAYS');
      if (!(days > 0)) throw conflict('Hóa đơn thuộc ca đã chốt, không thể hủy', 'SHIFT_CLOSED');
      const [{ late }] = await query('SELECT ? < NOW() - INTERVAL ? DAY AS late', [s.createdAt, days], conn);
      if (late) throw conflict(`Chỉ hoàn hóa đơn trong ${days} ngày kể từ lúc bán`, 'POS_REFUND_WINDOW_EXPIRED');
      voidShiftId = (await requireOpenShift(actor, conn)).shiftId;
    }
    const items = await query('SELECT editionId, quantity FROM PosSaleItem WHERE saleId = ? ORDER BY editionId', [saleId], conn);
    for (const it of items) {
      await moveOnHand(conn, {
        editionId: it.editionId,
        delta: it.quantity,
        type: MOVEMENT_TYPE.RETURN,
        refType: MOVEMENT_REF.POS_SALE,
        refId: saleId,
        reason: `Hủy hóa đơn ${s.saleCode}: ${reason}`.slice(0, 255),
        actor,
      });
    }
    await query(
      `UPDATE PosSale SET status = 'VOIDED', voidReason = ?, voidedAt = NOW(), voidedShiftId = ? WHERE saleId = ?`,
      [reason, voidShiftId, saleId],
      conn,
    );
    await query('UPDATE Quotation SET convertedSaleId = NULL WHERE convertedSaleId = ?', [saleId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'VOID', entityType: 'POS_SALE', entityId: saleId, reason });
    return getSale(saleId, conn);
  });
}

export function lineReturnAmount({ unitPrice, quantity, lineTotal }, qty, { discountAmount, gross }) {
  const share = gross > 0 ? Math.floor((Number(discountAmount) * Number(lineTotal)) / gross) : 0;
  return Number(unitPrice) * qty - Math.floor((share * qty) / quantity);
}

export async function returnSaleItems(actor, saleId, { lines, reason }) {
  return withTx(async (conn) => {
    const shift = await requireOpenShift(actor, conn);
    const [s] = await query('SELECT * FROM PosSale WHERE saleId = ? FOR UPDATE', [saleId], conn);
    if (!s) throw notFound('Không tìm thấy hóa đơn');
    if (s.status === SALE_STATUS.VOIDED) throw conflict('Hóa đơn đã được hủy', 'SALE_ALREADY_VOIDED');
    if (s.shiftId !== shift.shiftId) {
      const days = await getInt('POS_REFUND_DAYS');
      if (!(days > 0)) throw conflict('Hóa đơn thuộc ca khác, không thể trả hàng', 'SHIFT_CLOSED');
      const [{ late }] = await query('SELECT ? < NOW() - INTERVAL ? DAY AS late', [s.createdAt, days], conn);
      if (late) throw conflict(`Chỉ nhận trả hàng trong ${days} ngày kể từ lúc bán`, 'POS_REFUND_WINDOW_EXPIRED');
    }
    const items = await query(
      'SELECT editionId, quantity, unitPrice, lineTotal FROM PosSaleItem WHERE saleId = ? ORDER BY editionId FOR UPDATE',
      [saleId],
      conn,
    );
    const done = new Map(
      (
        await query(
          `SELECT ri.editionId, SUM(ri.quantity) AS qty FROM PosSaleReturnItem ri JOIN PosSaleReturn pr ON pr.returnId = ri.returnId WHERE pr.saleId = ? GROUP BY ri.editionId`,
          [saleId],
          conn,
        )
      ).map((r) => [r.editionId, Number(r.qty)]),
    );
    const [{ refunded }] = await query('SELECT COALESCE(SUM(amount), 0) AS refunded FROM PosSaleReturn WHERE saleId = ?', [saleId], conn);
    const want = new Map();
    for (const l of lines) want.set(l.editionId, (want.get(l.editionId) ?? 0) + l.quantity);
    const gross = items.reduce((n, i) => n + Number(i.lineTotal), 0);
    let amount = 0;
    let remainingAfter = 0;
    for (const it of items) {
      const qty = want.get(it.editionId) ?? 0;
      const left = it.quantity - (done.get(it.editionId) ?? 0);
      if (qty > left) throw conflict(`Chỉ còn ${left} cuốn có thể trả cho dòng này`, 'RETURN_QTY_EXCEEDED', { editionId: it.editionId, returnable: left });
      amount += qty > 0 ? lineReturnAmount(it, qty, { discountAmount: s.discountAmount, gross }) : 0;
      remainingAfter += left - qty;
    }
    if ([...want.keys()].some((id) => !items.some((i) => i.editionId === id))) throw unprocessable('Sách không thuộc hóa đơn này', 'RETURN_ITEM_NOT_IN_SALE');
    if (remainingAfter === 0) amount = Number(s.totalAmount) - Number(refunded);
    const [{ cashPaid }] = await query(`SELECT COALESCE(SUM(amount), 0) AS cashPaid FROM PosSalePayment WHERE saleId = ? AND method = 'CASH'`, [saleId], conn);
    const [{ cashBack }] = await query('SELECT COALESCE(SUM(cashAmount), 0) AS cashBack FROM PosSaleReturn WHERE saleId = ?', [saleId], conn);
    const cashAmount =
      remainingAfter === 0
        ? Number(cashPaid) - Number(cashBack)
        : Number(s.totalAmount) > 0
          ? Math.floor((amount * Number(cashPaid)) / Number(s.totalAmount))
          : 0;
    const returnId = uuid();
    await query(
      'INSERT INTO PosSaleReturn (returnId, saleId, shiftId, staffId, amount, cashAmount, reason) VALUES (?,?,?,?,?,?,?)',
      [returnId, saleId, shift.shiftId, actor.staffId, amount, cashAmount, reason],
      conn,
    );
    for (const [editionId, qty] of [...want].sort(([a], [b]) => a.localeCompare(b))) {
      await query('INSERT INTO PosSaleReturnItem (returnId, editionId, quantity) VALUES (?,?,?)', [returnId, editionId, qty], conn);
      await moveOnHand(conn, {
        editionId,
        delta: qty,
        type: MOVEMENT_TYPE.RETURN,
        refType: MOVEMENT_REF.POS_SALE,
        refId: saleId,
        reason: `Trả hàng hóa đơn ${s.saleCode}: ${reason}`.slice(0, 255),
        actor,
      });
    }
    await audit(conn, { actorId: actor.accountId, action: 'RETURN', entityType: 'POS_SALE', entityId: saleId, newValue: { returnId, amount, lines }, reason });
    return getSale(saleId, conn);
  });
}
