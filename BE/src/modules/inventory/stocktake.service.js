import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { getInt } from '../../lib/params.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { STOCKTAKE_STATUS as S, ROLE } from '../../constants.js';
import { resolveLines } from './lines.js';
import { resolveLocation } from './location.service.js';
import { applyCounts, assertCountedAt, openStockTakeOf } from './inventory.service.js';
import { loadLines, summarize } from './stocktake.query.js';
import { toCents } from '../../utils/format.js';

const lock = async (conn, id, status, msg, code) => {
  const [t] = await query('SELECT * FROM StockTake WHERE stockTakeId = ? FOR UPDATE', [id], conn);
  if (!t) throw notFound('Không tìm thấy phiếu kiểm kê');
  if (status && ![status].flat().includes(t.status)) throw conflict(msg, code);
  return t;
};

const guardOpen = async (conn, editionIds) => {
  const codes = await openStockTakeOf(conn, editionIds);
  if (codes.length)
    throw conflict(`Có sách đang nằm trong phiếu kiểm kê khác chưa kết thúc: ${codes.join(', ')}`, 'EDITION_IN_STOCKTAKE', { stockTakes: codes });
};

export async function createStockTake(actor, { note, lines }) {
  return withTx(async (conn) => {
    let ids;
    if (lines) {
      const { resolved, errors } = await resolveLines(
        conn,
        lines.map((l) => ({ editionId: l.editionId, isbn: l.isbn, sku: l.sku, quantity: 0 })),
        { needCost: false, allowDiscontinued: true },
      );
      if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
      ids = resolved.map((r) => r.editionId);
    } else
      ids = (
        await query('SELECT i.editionId FROM Inventory i JOIN Edition e ON e.editionId = i.editionId WHERE i.qtyOnHand > 0 OR e.shelfId IS NOT NULL', [], conn)
      ).map((r) => r.editionId);
    if (!ids.length) throw unprocessable('Không có ấn bản nào để kiểm kê', 'NO_LINES');
    const snap = await query('SELECT editionId, qtyOnHand FROM Inventory WHERE editionId IN (?) ORDER BY editionId', [ids], conn);
    await guardOpen(conn, ids);
    const stockTakeId = uuid(),
      stockTakeCode = datedCode('KK');
    await query(
      'INSERT INTO StockTake (stockTakeId, stockTakeCode, note, snapshotAt, createdBy) VALUES (?,?,?,NOW(),?)',
      [stockTakeId, stockTakeCode, note ?? null, actor.staffId],
      conn,
    );
    await query(
      'INSERT INTO StockTakeLine (lineId, stockTakeId, editionId, systemQty) VALUES ?',
      [snap.map((r) => [uuid(), stockTakeId, r.editionId, r.qtyOnHand])],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'STOCK_TAKE_SESSION',
      entityId: stockTakeId,
      newValue: { stockTakeCode, totalLines: snap.length },
      reason: note,
    });
    return { stockTakeId, stockTakeCode, status: S.COUNTING, totalLines: snap.length };
  });
}

export async function recordCounts(actor, stockTakeId, { lines }) {
  const maxHours = await getInt('STOCKTAKE_MAX_AGE_HOURS');
  lines.forEach((l) => l.countedAt && assertCountedAt(l.countedAt, maxHours));
  return withTx(async (conn) => {
    await lock(conn, stockTakeId, S.COUNTING, 'Phiếu kiểm kê không còn ở trạng thái đang đếm', 'STOCKTAKE_NOT_COUNTING');
    const { resolved, errors } = await resolveLines(
      conn,
      lines.map((l) => ({ editionId: l.editionId, isbn: l.isbn, sku: l.sku, quantity: l.countedQty })),
      { needCost: false, allowDiscontinued: true },
    );
    if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
    const existing = new Set((await query('SELECT editionId FROM StockTakeLine WHERE stockTakeId = ?', [stockTakeId], conn)).map((r) => r.editionId));
    const fresh = resolved.filter((r) => !existing.has(r.editionId)).map((r) => r.editionId);
    await guardOpen(conn, fresh);
    for (const [i, r] of resolved.entries()) {
      const l = lines[i],
        loc = await resolveLocation(conn, l),
        at = l.countedAt ? new Date(l.countedAt) : new Date(),
        vals = [r.quantity, at, actor.staffId, l.type ?? 'ADJUST', loc?.locationId ?? null, l.note ?? null];
      if (existing.has(r.editionId))
        await query(
          'UPDATE StockTakeLine SET countedQty = ?, countedAt = ?, countedBy = ?, lineType = ?, locationId = ?, note = ? WHERE stockTakeId = ? AND editionId = ?',
          [...vals, stockTakeId, r.editionId],
          conn,
        );
      else {
        const [inv] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ? FOR UPDATE', [r.editionId], conn);
        if (!inv) throw unprocessable(`Thiếu dòng Inventory cho ${r.editionId}`, 'INVENTORY_MISSING');
        await query(
          'INSERT INTO StockTakeLine (lineId, stockTakeId, editionId, systemQty, countedQty, countedAt, countedBy, lineType, locationId, note) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [uuid(), stockTakeId, r.editionId, inv.qtyOnHand, ...vals],
          conn,
        );
      }
    }
    return { recorded: resolved.length, added: fresh.length };
  });
}

export async function submitStockTake(actor, stockTakeId, { skipUncounted }) {
  return withTx(async (conn) => {
    const t = await lock(conn, stockTakeId, S.COUNTING, 'Chỉ nộp được phiếu đang đếm', 'STOCKTAKE_NOT_COUNTING');
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM StockTakeLine WHERE stockTakeId = ? AND countedQty IS NULL', [stockTakeId], conn);
    if (n && !skipUncounted) throw conflict(`Còn ${n} dòng chưa đếm`, 'UNCOUNTED_LINES', { uncounted: n });
    if (n) await query('DELETE FROM StockTakeLine WHERE stockTakeId = ? AND countedQty IS NULL', [stockTakeId], conn);
    const summary = summarize(await loadLines(stockTakeId, t.status, conn));
    if (!summary.counted) throw unprocessable('Chưa đếm dòng nào', 'NO_COUNTED_LINES');
    await query(
      'UPDATE StockTake SET status = ?, varianceQty = ?, varianceValue = ?, submittedBy = ?, submittedAt = NOW(), reviewNote = NULL WHERE stockTakeId = ?',
      [S.SUBMITTED, summary.netQty, summary.netValue, actor.staffId, stockTakeId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'SUBMIT',
      entityType: 'STOCK_TAKE_SESSION',
      entityId: stockTakeId,
      oldValue: { status: S.COUNTING },
      newValue: { status: S.SUBMITTED, skipped: n, ...summary },
    });
    return { stockTakeId, status: S.SUBMITTED, skipped: Number(n), summary };
  });
}

export async function rejectStockTake(actor, stockTakeId, { reason, recountEditionIds = [] }) {
  return withTx(async (conn) => {
    await lock(conn, stockTakeId, S.SUBMITTED, 'Chỉ trả lại được phiếu đang chờ duyệt', 'STOCKTAKE_NOT_SUBMITTED');
    if (recountEditionIds.length)
      await query(
        'UPDATE StockTakeLine SET countedQty = NULL, countedAt = NULL, countedBy = NULL WHERE stockTakeId = ? AND editionId IN (?)',
        [stockTakeId, recountEditionIds],
        conn,
      );
    await query(
      'UPDATE StockTake SET status = ?, reviewNote = ?, reviewedBy = ?, reviewedAt = NOW(), submittedBy = NULL, submittedAt = NULL, varianceQty = 0, varianceValue = 0 WHERE stockTakeId = ?',
      [S.COUNTING, reason, actor.staffId, stockTakeId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'REJECT',
      entityType: 'STOCK_TAKE_SESSION',
      entityId: stockTakeId,
      oldValue: { status: S.SUBMITTED },
      newValue: { status: S.COUNTING, recount: recountEditionIds.length },
      reason,
    });
    return { stockTakeId, status: S.COUNTING, recount: recountEditionIds.length };
  });
}

export async function approveStockTake(actor, stockTakeId, { note }) {
  return withTx(async (conn) => {
    const t = await lock(conn, stockTakeId, S.SUBMITTED, 'Chỉ duyệt được phiếu đang chờ duyệt', 'STOCKTAKE_NOT_SUBMITTED');
    if (actor.role !== ROLE.ADMIN && t.submittedBy === actor.staffId) throw forbidden('Người nộp phiếu không được tự duyệt', 'SELF_APPROVAL');
    if (actor.role !== ROLE.ADMIN) {
      const [counter] = await query('SELECT 1 AS x FROM StockTakeLine WHERE stockTakeId = ? AND countedBy = ? LIMIT 1', [stockTakeId, actor.staffId], conn);
      if (counter) throw forbidden('Người đếm không được tự duyệt', 'SELF_APPROVAL');
    }
    const lines = await loadLines(stockTakeId, t.status, conn);
    const rows = [];
    for (const l of lines) {
      rows.push({
        editionId: l.editionId,
        isbn: l.isbn,
        title: l.title,
        type: l.type,
        counted: l.countedQty,
        countedAt: l.countedAt,
        loc: await resolveLocation(conn, { locationId: l.locationId }),
      });
    }
    const reason = `Kiểm kê ${t.stockTakeCode}${note ? `: ${note}` : ''}`.slice(0, 255);
    const { report, problems } = await applyCounts(conn, actor, { batchId: stockTakeId, reason, rows });
    if (problems.length) throw conflict('Không thể duyệt: có dòng vi phạm', 'ADJUST_REJECTED', problems);
    const cost = new Map(lines.map((l) => [l.editionId, toCents(l.unitCost)]));
    let qty = 0,
      cents = 0;
    for (const r of report) {
      qty += r.diff;
      cents += r.diff * cost.get(r.editionId);
      await query(
        'UPDATE StockTakeLine SET expectedQty = ?, diffQty = ?, unitCost = ? WHERE stockTakeId = ? AND editionId = ?',
        [r.expectedAtCount, r.diff, cost.get(r.editionId) / 100, stockTakeId, r.editionId],
        conn,
      );
    }
    await query(
      'UPDATE StockTake SET status = ?, varianceQty = ?, varianceValue = ?, reviewedBy = ?, reviewedAt = NOW(), reviewNote = ? WHERE stockTakeId = ?',
      [S.APPROVED, qty, cents / 100, actor.staffId, note ?? null, stockTakeId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'APPROVE',
      entityType: 'STOCK_TAKE_SESSION',
      entityId: stockTakeId,
      oldValue: { status: S.SUBMITTED },
      newValue: { status: S.APPROVED, changed: report.filter((r) => r.diff !== 0).length, varianceQty: qty, varianceValue: cents / 100 },
      reason: note,
    });
    return { stockTakeId, status: S.APPROVED, changed: report.filter((r) => r.diff !== 0).length, varianceQty: qty, varianceValue: cents / 100 };
  });
}

export async function cancelStockTake(actor, stockTakeId, { reason }) {
  return withTx(async (conn) => {
    const t = await lock(conn, stockTakeId, [S.COUNTING, S.SUBMITTED], 'Chỉ hủy được phiếu chưa duyệt', 'STOCKTAKE_NOT_CANCELLABLE');
    await query('UPDATE StockTake SET status = ?, reviewNote = ? WHERE stockTakeId = ?', [S.CANCELLED, reason, stockTakeId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CANCEL',
      entityType: 'STOCK_TAKE_SESSION',
      entityId: stockTakeId,
      oldValue: { status: t.status },
      newValue: { status: S.CANCELLED },
      reason,
    });
    return { stockTakeId, status: S.CANCELLED };
  });
}
