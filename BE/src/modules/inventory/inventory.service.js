import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { notFound, unprocessable, conflict } from '../../utils/errors.js';
import { resolveLines } from './lines.js';
import { recomputeStockLevels } from './inventory.jobs.js';
import { resolveLocation, pickFrom, receiveInto } from './location.service.js';
import { SUPPLIER_STATUS, MOVEMENT_TYPE, MOVEMENT_REF } from '../../constants.js';
import { recordMovement } from './movement.js';
import { getInt } from '../../lib/params.js';
import { lineProblem, OFF_HAND_MOVEMENTS } from './stocktake.rules.js';

export async function updateSettings(actor, editionId, d) {
  return withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Inventory WHERE editionId = ? FOR UPDATE', [editionId], conn);
    if (!cur) throw notFound('Không tìm thấy ấn bản');
    if (d.defaultSupplierId) {
      const [s] = await query('SELECT status FROM Supplier WHERE supplierId = ?', [d.defaultSupplierId], conn);
      if (!s) throw notFound('Không tìm thấy nhà cung cấp');
      if (s.status !== SUPPLIER_STATUS.ACTIVE) throw unprocessable('Nhà cung cấp đã ngừng hợp tác', 'SUPPLIER_INACTIVE');
    }
    const sets = [],
      params = [];
    if (d.resetToAuto) sets.push('minStockOverridden = FALSE', 'reorderOverridden = FALSE', 'supplierOverridden = FALSE');
    if (d.minStockLevel !== undefined) {
      sets.push('minStockLevel = ?', 'minStockOverridden = TRUE');
      params.push(d.minStockLevel);
    }
    if (d.reorderQty !== undefined) {
      sets.push('reorderQty = ?', 'reorderOverridden = TRUE');
      params.push(d.reorderQty);
    }
    if (d.defaultSupplierId !== undefined) {
      sets.push('defaultSupplierId = ?', 'supplierOverridden = TRUE');
      params.push(d.defaultSupplierId);
    }
    await query(`UPDATE Inventory SET ${sets.join(', ')} WHERE editionId = ?`, [...params, editionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE_STOCK_SETTINGS',
      entityType: 'INVENTORY',
      entityId: editionId,
      oldValue: { minStockLevel: cur.minStockLevel, reorderQty: cur.reorderQty, defaultSupplierId: cur.defaultSupplierId },
      newValue: d,
    });
    if (d.resetToAuto) await recomputeStockLevels({ editionId, conn });
    const [after] = await query('SELECT * FROM Inventory WHERE editionId = ?', [editionId], conn);
    return after;
  });
}

export function assertCountedAt(countedAt, maxHours) {
  const t = new Date(countedAt).getTime();
  if (t > Date.now() + 60_000) throw unprocessable('Thời điểm đếm không được ở tương lai', 'INVALID_COUNTED_AT');
  if (maxHours > 0 && t < Date.now() - maxHours * 3600_000)
    throw unprocessable(`Thời điểm đếm quá cũ (tối đa ${maxHours} giờ trước), hãy kiểm kê lại`, 'INVALID_COUNTED_AT');
}

export async function openStockTakeOf(conn, editionIds) {
  if (!editionIds.length) return [];
  const rows = await query(
    `SELECT DISTINCT t.stockTakeCode FROM StockTakeLine l JOIN StockTake t ON t.stockTakeId = l.stockTakeId
      WHERE l.editionId IN (?) AND t.status IN ('COUNTING','SUBMITTED') ORDER BY t.stockTakeCode LIMIT 5`,
    [editionIds],
    conn,
  );
  return rows.map((r) => r.stockTakeCode);
}

export const movedSince = async (conn, editionId, at) => {
  const [{ m }] = await query(
    `SELECT COALESCE(SUM(quantity), 0) AS m FROM StockMovement WHERE editionId = ? AND createdAt > ? AND movementType NOT IN ${OFF_HAND_MOVEMENTS}`,
    [editionId, new Date(at)],
    conn,
  );
  return Number(m);
};

export async function applyCounts(conn, actor, { batchId, reason, rows }) {
  const report = [],
    problems = [];
  for (const r of [...rows].sort((a, b) => a.editionId.localeCompare(b.editionId))) {
    const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ? FOR UPDATE', [r.editionId], conn);
    if (!inv) throw unprocessable(`Thiếu dòng Inventory cho ${r.isbn ?? r.editionId}`, 'INVENTORY_MISSING');
    const moved = r.countedAt ? await movedSince(conn, r.editionId, r.countedAt) : 0;
    const expected = inv.qtyOnHand - moved,
      diff = r.counted - expected,
      actual = inv.qtyOnHand + diff;
    const line = { editionId: r.editionId, isbn: r.isbn, title: r.title, type: r.type, before: inv.qtyOnHand, after: actual, diff };
    if (r.countedAt) Object.assign(line, { counted: r.counted, expectedAtCount: expected, movedSince: moved });
    const problem = lineProblem({ type: r.type, counted: r.counted, moved, diff, actual, reserved: inv.qtyReserved });
    if (problem) {
      problems.push({ isbn: r.isbn, ...problem });
      continue;
    }
    report.push(line);
    if (diff === 0) continue;
    const ref = { editionId: r.editionId, quantity: Math.abs(diff), referenceType: MOVEMENT_REF.STOCK_TAKE, referenceId: batchId };
    if (diff < 0) await pickFrom(conn, actor, r.loc, ref);
    await query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [actual, r.editionId], conn);
    await recordMovement(conn, {
      editionId: r.editionId,
      type: r.type,
      quantity: diff,
      qtyAfter: actual,
      refType: MOVEMENT_REF.STOCK_TAKE,
      refId: batchId,
      reason,
      actor,
    });
    if (diff > 0) await receiveInto(conn, actor, r.loc, ref);
  }
  return { report, problems };
}

export async function adjustStock(actor, { reason, lines, countedAt }) {
  if (countedAt) assertCountedAt(countedAt, await getInt('STOCKTAKE_MAX_AGE_HOURS'));
  return withTx(async (conn) => {
    const { resolved, errors } = await resolveLines(
      conn,
      lines.map((l) => ({ editionId: l.editionId, isbn: l.isbn, sku: l.sku, quantity: l.actualQty })),
      { needCost: false, allowDiscontinued: true },
    );
    if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
    const locked = await openStockTakeOf(
      conn,
      resolved.map((r) => r.editionId),
    );
    if (locked.length)
      throw conflict(`Có sách đang nằm trong phiếu kiểm kê chưa kết thúc: ${locked.join(', ')}`, 'EDITION_IN_STOCKTAKE', { stockTakes: locked });
    const rows = [];
    for (const [i, r] of resolved.entries())
      rows.push({
        editionId: r.editionId,
        isbn: r.isbn,
        title: r.title,
        counted: r.quantity,
        countedAt,
        type: lines[i].type,
        loc: await resolveLocation(conn, lines[i]),
      });
    const batchId = uuid();
    const { report, problems } = await applyCounts(conn, actor, { batchId, reason, rows });
    if (problems.length) throw conflict('Không thể điều chỉnh: có dòng vi phạm', 'ADJUST_REJECTED', problems);
    await audit(conn, { actorId: actor.accountId, action: 'STOCK_TAKE', entityType: 'STOCK_TAKE', entityId: batchId, newValue: { lines: report }, reason });
    return { batchId, changed: report.filter((l) => l.diff !== 0).length, lines: report };
  });
}

export async function inspectPending(actor, editionId, { goodQty, damagedQty, reason }) {
  return withTx(async (conn) => {
    const [inv] = await query('SELECT qtyOnHand, qtyPendingInspection FROM Inventory WHERE editionId = ? FOR UPDATE', [editionId], conn);
    if (!inv) throw notFound('Không tìm thấy ấn bản');
    if (goodQty + damagedQty > inv.qtyPendingInspection) throw unprocessable(`Chỉ có ${inv.qtyPendingInspection} cuốn đang chờ kiểm`, 'EXCEEDS_PENDING');
    const qtyAfter = inv.qtyOnHand + goodQty;
    const inspectionId = uuid();
    await query(
      'UPDATE Inventory SET qtyPendingInspection = qtyPendingInspection - ?, qtyOnHand = ? WHERE editionId = ?',
      [goodQty + damagedQty, qtyAfter, editionId],
      conn,
    );
    const moves = [
      [MOVEMENT_TYPE.RESTORE, goodQty, 'Kiểm hàng chờ kiểm: còn nguyên vẹn'],
      [MOVEMENT_TYPE.WRITE_OFF, -damagedQty, 'Kiểm hàng chờ kiểm: hư hỏng, loại khỏi kho'],
    ];
    for (const [type, quantity, fallback] of moves) {
      if (!quantity) continue;
      await recordMovement(conn, {
        editionId,
        type,
        quantity,
        qtyAfter,
        refType: MOVEMENT_REF.INSPECTION,
        refId: inspectionId,
        reason: reason ?? fallback,
        actor,
      });
    }
    await audit(conn, {
      actorId: actor.accountId,
      action: 'INSPECT',
      entityType: 'INVENTORY',
      entityId: editionId,
      newValue: { inspectionId, goodQty, damagedQty },
      reason,
    });
    return { inspectionId, editionId, qtyOnHand: qtyAfter, qtyPendingInspection: inv.qtyPendingInspection - goodQty - damagedQty };
  });
}
