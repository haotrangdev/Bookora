import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { normalizeIsbn } from '../../utils/text.js';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound, conflict, unprocessable } from '../../utils/errors.js';
import { weightedAverageCost, costAfterAdjustment, landedUnitCosts } from './costing.js';
import { toCents } from '../../utils/format.js';
import { resolveLines, money } from './lines.js';
import { MOVEMENT_REF, MOVEMENT_TYPE, SUPPLIER_STATUS, VOUCHER_STATUS } from '../../constants.js';
import { getInt } from '../../lib/params.js';
import { dateOnly } from '../../utils/date.js';
import { resolveLocation, receiveInto } from './location.service.js';
import { recordMovement } from './movement.js';

const assertDueDate = (dueDate, importDate) => {
  if (dueDate && dateOnly(dueDate) < dateOnly(importDate)) throw unprocessable('Hạn trả không được trước ngày nhập', 'DUE_BEFORE_IMPORT');
};

async function assertPoUsable(conn, purchaseOrderId, supplierId, resolved, lock = 'FOR SHARE') {
  const [po] = await query(`SELECT * FROM PurchaseOrder WHERE purchaseOrderId = ? ${lock}`, [purchaseOrderId], conn);
  if (!po) throw notFound('Không tìm thấy phiếu đặt hàng');
  if (!['OPEN', 'PARTIALLY_RECEIVED'].includes(po.status)) throw conflict('Phiếu đặt hàng không còn chờ nhận', 'PO_NOT_OPEN');
  if (po.supplierId !== supplierId) throw unprocessable('Phiếu đặt hàng thuộc nhà cung cấp khác', 'PO_SUPPLIER_MISMATCH');
  const details = await query('SELECT editionId FROM PurchaseOrderDetail WHERE purchaseOrderId = ?', [purchaseOrderId], conn);
  const allowed = new Set(details.map((d) => d.editionId));
  const extra = resolved.filter((r) => !allowed.has(r.editionId));
  if (extra.length)
    throw unprocessable(
      'Có đầu sách không thuộc phiếu đặt hàng',
      'PO_LINE_MISMATCH',
      extra.map((r) => ({ isbn: r.isbn, title: r.title })),
    );
}

const costAnomalies = (rows) =>
  rows
    .map((r) => ({ ...r, unitCost: Number(r.unitCost), listPrice: Number(r.listPrice) }))
    .filter((r) => r.unitCost === 0 || (r.listPrice > 0 && r.unitCost > r.listPrice))
    .map((r) => ({
      code: r.unitCost === 0 ? 'COST_ZERO' : 'COST_ABOVE_LIST',
      sku: r.sku ?? null,
      isbn: r.isbn,
      title: r.title,
      unitCost: r.unitCost,
      listPrice: r.listPrice,
    }));

const withLot = (resolved, lines) => resolved.map((r, i) => ({ ...r, lotCode: lines[i].lotCode ?? null }));

const draftLines = (conn, voucherId) =>
  query(
    `SELECT d.editionId, e.isbn, w.title FROM ImportVoucherDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId WHERE d.voucherId = ?`,
    [voucherId],
    conn,
  );

async function insertDetails(conn, voucherId, resolved) {
  let totalQty = 0,
    totalCents = 0;
  for (const r of resolved) {
    const cents = toCents(r.unitCost),
      lineCents = r.quantity * cents;
    await query(
      `INSERT INTO ImportVoucherDetail (detailId, voucherId, editionId, quantity, unitCost, lineTotal, lotCode) VALUES (?,?,?,?,?,?,?)`,
      [uuid(), voucherId, r.editionId, r.quantity, money(cents), money(lineCents), r.lotCode ?? null],
      conn,
    );
    totalQty += r.quantity;
    totalCents += lineCents;
  }
  await query('UPDATE ImportVoucher SET totalQuantity = ?, totalAmount = ? WHERE voucherId = ?', [totalQty, money(totalCents), voucherId], conn);
  return { totalQuantity: totalQty, totalAmount: totalCents / 100 };
}

export async function previewLines(supplierId, lines) {
  const [sup] = await query('SELECT supplierId, status FROM Supplier WHERE supplierId = ?', [supplierId]);
  if (!sup) throw notFound('Không tìm thấy nhà cung cấp');
  const { resolved, errors } = await resolveLines(undefined, lines, { supplierId });
  const totalAmount = resolved.reduce((s, r) => s + r.quantity * toCents(r.unitCost), 0) / 100;
  const linked = resolved.length
    ? new Set(
        (await query('SELECT editionId FROM SupplierEdition WHERE supplierId = ? AND editionId IN (?)', [supplierId, resolved.map((r) => r.editionId)])).map(
          (r) => r.editionId,
        ),
      )
    : new Set();
  const warnings = [
    ...resolved
      .filter((r) => !linked.has(r.editionId))
      .map((r) => ({ code: 'SUPPLIER_NOT_LINKED', sku: r.sku, isbn: r.isbn, title: r.title, message: `NCC chưa từng cung cấp "${r.title}"` })),
    ...costAnomalies(resolved).map((a) => ({ ...a, message: `Giá nhập "${a.title}" bất thường (${a.unitCost} so với giá bìa ${a.listPrice})` })),
  ];
  return {
    supplierActive: sup.status === SUPPLIER_STATUS.ACTIVE,
    valid: resolved,
    errors,
    warnings,
    totalQuantity: resolved.reduce((s, r) => s + r.quantity, 0),
    totalAmount,
  };
}

export const createDraft = (actor, d) => withTx((conn) => createDraftTx(conn, actor, d));

export const createAndConfirm = (actor, d, location) =>
  withTx(async (conn) => {
    const draft = await createDraftTx(conn, actor, d);
    return { ...(await confirmTx(conn, actor, draft.voucherId, undefined, location, d.acknowledgeCostWarnings)), voucherCode: draft.voucherCode };
  });

async function createDraftTx(conn, actor, d) {
  const [sup] = await query('SELECT supplierId, status FROM Supplier WHERE supplierId = ? FOR SHARE', [d.supplierId], conn);
  if (!sup) throw notFound('Không tìm thấy nhà cung cấp');
  if (sup.status !== SUPPLIER_STATUS.ACTIVE) throw unprocessable('Nhà cung cấp đã ngừng hợp tác', 'SUPPLIER_INACTIVE');
  const { resolved: base, errors } = await resolveLines(conn, d.lines, { supplierId: d.supplierId });
  if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
  const resolved = withLot(base, d.lines);
  if (d.purchaseOrderId) await assertPoUsable(conn, d.purchaseOrderId, d.supplierId, resolved);

  assertDueDate(d.dueDate, d.importDate);
  const voucherId = uuid();
  const voucherCode = d.voucherCode || datedCode('PN');
  try {
    await query(
      `INSERT INTO ImportVoucher (voucherId, voucherCode, supplierId, purchaseOrderId, importDate, dueDate, extraCost, createdBy) VALUES (?,?,?,?,?,?,?,?)`,
      [voucherId, voucherCode, d.supplierId, d.purchaseOrderId ?? null, d.importDate, d.dueDate ?? null, d.extraCost ?? 0, actor.staffId],
      conn,
    );
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw conflict('Mã phiếu nhập đã tồn tại trong nhà cung cấp này', 'VOUCHER_CODE_EXISTS');
    throw e;
  }
  const totals = await insertDetails(conn, voucherId, resolved);
  await audit(conn, {
    actorId: actor.accountId,
    action: 'CREATE',
    entityType: 'IMPORT_VOUCHER',
    entityId: voucherId,
    newValue: { voucherCode, supplierId: d.supplierId, ...totals },
  });
  return { voucherId, voucherCode, status: 'DRAFT', ...totals };
}

async function lockVoucher(conn, voucherId) {
  const [v] = await query('SELECT * FROM ImportVoucher WHERE voucherId = ? FOR UPDATE', [voucherId], conn);
  if (!v) throw notFound('Không tìm thấy phiếu nhập');
  return v;
}

export async function updateDraft(actor, voucherId, d) {
  return withTx(async (conn) => {
    const v = await lockVoucher(conn, voucherId);
    if (v.status !== VOUCHER_STATUS.DRAFT) throw conflict('Chỉ sửa được phiếu nhập chưa xác nhận', 'VOUCHER_NOT_EDITABLE');
    let totals, resolved;
    if (d.lines) {
      const { resolved: base, errors } = await resolveLines(conn, d.lines, { supplierId: v.supplierId });
      if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
      resolved = withLot(base, d.lines);
    }
    const poId = d.purchaseOrderId === undefined ? v.purchaseOrderId : d.purchaseOrderId;
    if (poId && (resolved || d.purchaseOrderId !== undefined)) await assertPoUsable(conn, poId, v.supplierId, resolved ?? (await draftLines(conn, voucherId)));
    if (resolved) {
      await query('DELETE FROM ImportVoucherDetail WHERE voucherId = ?', [voucherId], conn);
      totals = await insertDetails(conn, voucherId, resolved);
    }
    assertDueDate(d.dueDate === undefined ? v.dueDate : d.dueDate, d.importDate ?? v.importDate);
    if (d.importDate) await query('UPDATE ImportVoucher SET importDate = ? WHERE voucherId = ?', [d.importDate, voucherId], conn);
    if (d.extraCost !== undefined) await query('UPDATE ImportVoucher SET extraCost = ? WHERE voucherId = ?', [d.extraCost, voucherId], conn);
    if (d.dueDate !== undefined) await query('UPDATE ImportVoucher SET dueDate = ? WHERE voucherId = ?', [d.dueDate, voucherId], conn);
    if (d.purchaseOrderId !== undefined) await query('UPDATE ImportVoucher SET purchaseOrderId = ? WHERE voucherId = ?', [d.purchaseOrderId, voucherId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE',
      entityType: 'IMPORT_VOUCHER',
      entityId: voucherId,
      newValue: { importDate: d.importDate, ...totals },
    });
    return { voucherId, status: 'DRAFT', ...(totals || {}) };
  });
}

export async function cancelDraft(actor, voucherId, reason) {
  return withTx(async (conn) => {
    const v = await lockVoucher(conn, voucherId);
    if (v.status !== VOUCHER_STATUS.DRAFT)
      throw conflict('Chỉ hủy được phiếu nhập chưa xác nhận (phiếu đã xác nhận cần phiếu điều chỉnh)', 'VOUCHER_NOT_CANCELLABLE');
    await query(`UPDATE ImportVoucher SET status = 'CANCELLED' WHERE voucherId = ?`, [voucherId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CANCEL',
      entityType: 'IMPORT_VOUCHER',
      entityId: voucherId,
      oldValue: { status: 'DRAFT' },
      newValue: { status: 'CANCELLED' },
      reason,
    });
    return { voucherId, status: 'CANCELLED' };
  });
}

export const confirmVoucher = (actor, voucherId, lines, location, acknowledgeCostWarnings) =>
  withTx((conn) => confirmTx(conn, actor, voucherId, lines, location, acknowledgeCostWarnings));

async function loadConfirmable(conn, voucherId) {
  const v = await lockVoucher(conn, voucherId);
  if (v.status !== VOUCHER_STATUS.DRAFT) throw conflict('Phiếu nhập đã được xác nhận hoặc đã hủy', 'VOUCHER_NOT_CONFIRMABLE');
  const [sup] = await query('SELECT status FROM Supplier WHERE supplierId = ? FOR SHARE', [v.supplierId], conn);
  if (sup?.status !== SUPPLIER_STATUS.ACTIVE) throw unprocessable('Nhà cung cấp đã ngừng hợp tác', 'SUPPLIER_INACTIVE');
  const details = await query(
    `SELECT d.detailId, d.editionId, d.quantity, d.unitCost, d.lotCode, e.sku, e.isbn, e.listPrice, w.title
       FROM ImportVoucherDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId
      WHERE d.voucherId = ? ORDER BY d.editionId`,
    [voucherId],
    conn,
  );
  if (!details.length) throw unprocessable('Phiếu nhập chưa có dòng hàng', 'EMPTY_VOUCHER');
  if (v.purchaseOrderId) await assertPoUsable(conn, v.purchaseOrderId, v.supplierId, details, 'FOR UPDATE');
  return { v, details };
}

function checkConfirmedLines(details, lines) {
  const given = new Map(lines.map((l) => [l.detailId, l]));
  if (given.size !== lines.length) throw unprocessable('Có dòng bị lặp trong dữ liệu xác nhận', 'DUPLICATE_LINE');
  const missing = details.filter((d) => !given.has(d.detailId)).map((d) => ({ detailId: d.detailId, isbn: d.isbn, title: d.title }));
  if (missing.length || given.size !== details.length) throw unprocessable('Cần xác nhận đủ mọi dòng của phiếu', 'MISSING_LINES', missing);
  const over = details
    .filter((d) => given.get(d.detailId).receivedQty > d.quantity)
    .map((d) => ({ detailId: d.detailId, isbn: d.isbn, title: d.title, ordered: d.quantity, received: given.get(d.detailId).receivedQty }));
  if (over.length) throw unprocessable('Số thực nhận vượt số trên phiếu; sửa phiếu nháp nếu nhận thêm', 'RECEIVED_EXCEEDS_VOUCHER', over);
  const mismatch = details
    .filter((d) => given.get(d.detailId).isbn && normalizeIsbn(given.get(d.detailId).isbn) !== d.isbn)
    .map((d) => ({ detailId: d.detailId, expected: d.isbn, scanned: given.get(d.detailId).isbn }));
  if (mismatch.length) throw unprocessable('ISBN quét không khớp với dòng hàng', 'ISBN_MISMATCH', mismatch);
  return given;
}

async function resolveReceipt(conn, details, lines, location) {
  const defaultLoc = await resolveLocation(conn, location);
  const received = new Map(details.map((d) => [d.detailId, d.quantity]));
  const lineLoc = new Map();
  if (lines) {
    const given = checkConfirmedLines(details, lines);
    for (const d of details) {
      const l = given.get(d.detailId);
      received.set(d.detailId, l.receivedQty);
      const own = await resolveLocation(conn, l);
      if (own) lineLoc.set(d.detailId, own);
    }
  }
  if (![...received.values()].some((q) => q > 0)) throw unprocessable('Không có cuốn nào được nhận', 'EMPTY_RECEIPT');
  return { received, lineLoc, defaultLoc };
}

async function settleLines(conn, details, { received, lineLoc, defaultLoc }) {
  const final = [];
  for (const d of details) {
    const qty = received.get(d.detailId);
    if (qty === 0) {
      await query('DELETE FROM ImportVoucherDetail WHERE detailId = ?', [d.detailId], conn);
      continue;
    }
    if (qty !== d.quantity)
      await query('UPDATE ImportVoucherDetail SET quantity = ?, lineTotal = ? WHERE detailId = ?', [qty, money(qty * toCents(d.unitCost)), d.detailId], conn);
    final.push({ ...d, quantity: qty, orderedQuantity: d.quantity, loc: lineLoc.get(d.detailId) ?? defaultLoc });
  }
  return final;
}

function assertCostsPlausible(final, acknowledged) {
  const anomalies = costAnomalies(final);
  if (!anomalies.length || acknowledged) return;
  const detail = anomalies.map((a) => `"${a.title}" (${a.unitCost} so với giá bìa ${a.listPrice})`).join('; ');
  throw unprocessable(`Giá nhập bất thường: ${detail}`, 'COST_SUSPICIOUS', anomalies);
}

async function receiveLine(conn, actor, v, d, landedCost) {
  const [inv] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
  if (!inv) throw new Error(`Thiếu dòng Inventory cho ${d.editionId}`);
  const [ed] = await query('SELECT costPrice FROM Edition WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
  const newCost = weightedAverageCost({ onHand: inv.qtyOnHand, currentCost: ed.costPrice, qty: d.quantity, unitCost: landedCost });
  const qtyAfter = inv.qtyOnHand + d.quantity;
  await query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [qtyAfter, d.editionId], conn);
  await query('UPDATE Edition SET costPrice = ? WHERE editionId = ?', [newCost, d.editionId], conn);
  await recordMovement(conn, {
    editionId: d.editionId,
    type: MOVEMENT_TYPE.IMPORT,
    quantity: d.quantity,
    qtyAfter,
    refType: MOVEMENT_REF.IMPORT_VOUCHER,
    refId: v.voucherId,
    actor,
  });
  await query(
    'INSERT INTO StockLot (lotId, editionId, supplierId, voucherId, detailId, lotCode, receivedQty, qtyRemaining, unitCost) VALUES (?,?,?,?,?,?,?,?,?)',
    [uuid(), d.editionId, v.supplierId, v.voucherId, d.detailId, d.lotCode ?? v.voucherCode, d.quantity, d.quantity, money(toCents(landedCost))],
    conn,
  );
  await receiveInto(conn, actor, d.loc, { editionId: d.editionId, quantity: d.quantity, referenceType: MOVEMENT_REF.IMPORT_VOUCHER, referenceId: v.voucherId });
  const [linked] = await query('SELECT 1 FROM SupplierEdition WHERE supplierId = ? AND editionId = ?', [v.supplierId, d.editionId], conn);
  await query(
    'INSERT IGNORE INTO SupplierEdition (supplierId, editionId, unitCost) VALUES (?,?,?)',
    [v.supplierId, d.editionId, money(toCents(Number(d.unitCost)))],
    conn,
  );
  return linked ? null : { isbn: d.isbn, title: d.title };
}

async function receiveAll(conn, actor, v, final) {
  const landed = landedUnitCosts(
    v.extraCost,
    final.map((f) => ({ quantity: f.quantity, unitCost: Number(f.unitCost) })),
  );
  const newSupplierLinks = [];
  for (const [idx, d] of final.entries()) {
    const link = await receiveLine(conn, actor, v, d, landed[idx]);
    if (link) newSupplierLinks.push(link);
  }
  const totalQty = final.reduce((n, d) => n + d.quantity, 0);
  const totalCents = final.reduce((n, d) => n + d.quantity * toCents(Number(d.unitCost)), 0);
  return { totalQty, totalCents, newSupplierLinks };
}

async function markConfirmed(conn, actor, v, { totalQty, totalCents }) {
  const [sup] = await query('SELECT paymentTermDays FROM Supplier WHERE supplierId = ?', [v.supplierId], conn);
  const term = sup?.paymentTermDays ?? (await getInt('SUPPLIER_PAYMENT_TERM_DAYS'));
  await query(
    `UPDATE ImportVoucher SET status = ?, totalQuantity = ?, totalAmount = ?, confirmedBy = ?, confirmedAt = NOW(), dueDate = COALESCE(dueDate, DATE_ADD(importDate, INTERVAL ? DAY)) WHERE voucherId = ?`,
    [VOUCHER_STATUS.CONFIRMED, totalQty, money(totalCents), actor.staffId, term, v.voucherId],
    conn,
  );
}

const poSummary = (po) => po && { poCode: po.poCode, status: po.status, variance: po.lines.filter((l) => l.outstanding || l.over) };

async function confirmTx(conn, actor, voucherId, lines, location = {}, acknowledgeCostWarnings = false) {
  const { v, details } = await loadConfirmable(conn, voucherId);
  const final = await settleLines(conn, details, await resolveReceipt(conn, details, lines, location));
  assertCostsPlausible(final, acknowledgeCostWarnings);
  const totals = await receiveAll(conn, actor, v, final);
  await markConfirmed(conn, actor, v, totals);
  const purchaseOrder = v.purchaseOrderId ? await applyReceiptToPo(conn, v.purchaseOrderId, final) : null;
  const totalAmount = totals.totalCents / 100;
  await audit(conn, {
    actorId: actor.accountId,
    action: 'CONFIRM',
    entityType: 'IMPORT_VOUCHER',
    entityId: voucherId,
    oldValue: { status: VOUCHER_STATUS.DRAFT },
    newValue: {
      status: VOUCHER_STATUS.CONFIRMED,
      totalQuantity: totals.totalQty,
      totalAmount,
      purchaseOrder: poSummary(purchaseOrder),
      adjustedLines: final.filter((f) => f.quantity !== f.orderedQuantity).map((f) => ({ isbn: f.isbn, ordered: f.orderedQuantity, received: f.quantity })),
    },
  });
  return {
    voucherId,
    status: VOUCHER_STATUS.CONFIRMED,
    totalQuantity: totals.totalQty,
    totalAmount,
    ...(purchaseOrder ? { purchaseOrder } : {}),
    ...(totals.newSupplierLinks.length ? { newSupplierLinks: totals.newSupplierLinks } : {}),
  };
}

async function applyReceiptToPo(conn, purchaseOrderId, final) {
  await query('SELECT purchaseOrderId FROM PurchaseOrder WHERE purchaseOrderId = ? FOR UPDATE', [purchaseOrderId], conn);
  for (const d of final) {
    await query(
      'UPDATE PurchaseOrderDetail SET qtyReceived = qtyReceived + ? WHERE purchaseOrderId = ? AND editionId = ?',
      [d.quantity, purchaseOrderId, d.editionId],
      conn,
    );
  }
  const [{ open }] = await query(
    'SELECT COUNT(*) AS open FROM PurchaseOrderDetail WHERE purchaseOrderId = ? AND qtyReceived < qtyOrdered',
    [purchaseOrderId],
    conn,
  );
  await query(
    `UPDATE PurchaseOrder SET status = ?, closedAt = ? WHERE purchaseOrderId = ? AND status IN ('OPEN','PARTIALLY_RECEIVED')`,
    [open ? 'PARTIALLY_RECEIVED' : 'RECEIVED', open ? null : new Date(), purchaseOrderId],
    conn,
  );
  const lines = await query(
    `SELECT e.isbn, w.title, d.qtyOrdered AS ordered, d.qtyReceived AS received, GREATEST(d.qtyOrdered - d.qtyReceived, 0) AS outstanding, GREATEST(d.qtyReceived - d.qtyOrdered, 0) AS overQty
       FROM PurchaseOrderDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId WHERE d.purchaseOrderId = ? ORDER BY e.isbn`,
    [purchaseOrderId],
    conn,
  );
  const [po] = await query('SELECT poCode, status FROM PurchaseOrder WHERE purchaseOrderId = ?', [purchaseOrderId], conn);
  const num = ({ overQty, ...l }) => ({
    ...l,
    ordered: Number(l.ordered),
    received: Number(l.received),
    outstanding: Number(l.outstanding),
    over: Number(overQty),
  });
  const out = lines.map(num);
  return {
    poCode: po.poCode,
    status: po.status,
    lines: out,
    warnings: out.filter((l) => l.over > 0).map((l) => ({ code: 'OVER_RECEIVED', isbn: l.isbn, over: l.over, message: `Nhận vượt đơn đặt ${l.over} cuốn` })),
  };
}

export async function adjustCost(actor, voucherId, { detailId, newUnitCost, reason, attachmentUrl }) {
  return withTx(async (conn) => {
    const v = await lockVoucher(conn, voucherId);
    if (v.status !== VOUCHER_STATUS.CONFIRMED) throw conflict('Chỉ điều chỉnh giá nhập cho phiếu đã xác nhận', 'VOUCHER_NOT_CONFIRMED');
    const [d] = await query('SELECT * FROM ImportVoucherDetail WHERE detailId = ? AND voucherId = ?', [detailId, voucherId], conn);
    if (!d) throw notFound('Không tìm thấy dòng hàng trong phiếu');
    const [last] = await query('SELECT newUnitCost FROM CostAdjustment WHERE detailId = ? ORDER BY createdAt DESC, adjustmentId LIMIT 1', [detailId], conn);
    const oldUnitCost = Number(last ? last.newUnitCost : d.unitCost);
    const newCents = toCents(newUnitCost);
    if (newCents === toCents(oldUnitCost)) throw badRequest('Giá nhập mới trùng giá hiện tại', 'NO_CHANGE');

    const [inv] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
    const [ed] = await query('SELECT costPrice FROM Edition WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
    const costAfter = costAfterAdjustment({ onHand: inv.qtyOnHand, currentCost: ed.costPrice, oldUnitCost, newUnitCost: newCents / 100, lotQty: d.quantity });
    const [{ returned }] = await query(
      `SELECT COALESCE(SUM(rd.quantity), 0) AS returned FROM SupplierReturnDetail rd JOIN SupplierReturn r ON r.returnId = rd.returnId
        WHERE r.voucherId = ? AND r.status = 'CONFIRMED' AND rd.editionId = ?`,
      [voucherId, d.editionId],
      conn,
    );
    const debtDeltaCents = (newCents - toCents(oldUnitCost)) * Math.max(d.quantity - Number(returned), 0);
    const newTotalCents = toCents(Number(v.totalAmount)) + debtDeltaCents;
    if (newTotalCents < toCents(Number(v.paidAmount)))
      throw unprocessable('Tổng tiền phiếu sau điều chỉnh thấp hơn số đã trả NCC; hãy ghi nhận NCC hoàn tiền trước', 'ADJUST_BELOW_PAID', {
        totalAfter: newTotalCents / 100,
        paidAmount: Number(v.paidAmount),
      });
    const adjustmentId = uuid();
    await query(
      `INSERT INTO CostAdjustment (adjustmentId, voucherId, detailId, editionId, oldUnitCost, newUnitCost, costBefore, costAfter, reason, attachmentUrl, createdBy)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        adjustmentId,
        voucherId,
        detailId,
        d.editionId,
        oldUnitCost.toFixed(2),
        money(newCents),
        ed.costPrice,
        costAfter,
        reason,
        attachmentUrl ?? null,
        actor.staffId,
      ],
      conn,
    );
    await query('UPDATE Edition SET costPrice = ? WHERE editionId = ?', [costAfter, d.editionId], conn);
    await query('UPDATE ImportVoucher SET totalAmount = ? WHERE voucherId = ?', [money(newTotalCents), voucherId], conn);
    await query('UPDATE StockLot SET unitCost = GREATEST(unitCost + ?, 0) WHERE detailId = ?', [money(newCents - toCents(oldUnitCost)), detailId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'COST_ADJUST',
      entityType: 'IMPORT_VOUCHER',
      entityId: voucherId,
      oldValue: { unitCost: oldUnitCost, costPrice: ed.costPrice, totalAmount: Number(v.totalAmount) },
      newValue: { unitCost: newCents / 100, costPrice: costAfter, totalAmount: newTotalCents / 100 },
      reason,
    });
    return {
      adjustmentId,
      editionId: d.editionId,
      oldUnitCost,
      newUnitCost: newCents / 100,
      costBefore: ed.costPrice,
      costAfter,
      totalAmount: newTotalCents / 100,
    };
  });
}
