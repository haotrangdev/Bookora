import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { isOn } from '../../lib/params.js';
import { VOUCHER_STATUS, ISSUE_REASONS_BY_TYPE, MOVEMENT_TYPE, MOVEMENT_REF, ISSUE_TYPE, ROLE } from '../../constants.js';
import { recordMovement } from './movement.js';
import { toCents } from '../../utils/format.js';
import { resolveLines, money } from './lines.js';
import { resolveLocation, pickFrom, assertNotReserved } from './location.service.js';

const lockIssue = async (conn, issueId) => {
  const [r] = await query('SELECT * FROM StockIssue WHERE issueId = ? FOR UPDATE', [issueId], conn);
  if (!r) throw notFound('Không tìm thấy phiếu xuất kho');
  return r;
};

async function priceDetails(conn, issueId) {
  const rows = await query(
    'SELECT d.detailId, d.quantity, e.costPrice FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId WHERE d.issueId = ?',
    [issueId],
    conn,
  );
  let totalQty = 0,
    totalCents = 0;
  for (const r of rows) {
    const cents = toCents(Number(r.costPrice)),
      line = r.quantity * cents;
    await query('UPDATE StockIssueDetail SET unitCost = ?, lineTotal = ? WHERE detailId = ?', [money(cents), money(line), r.detailId], conn);
    totalQty += r.quantity;
    totalCents += line;
  }
  await query('UPDATE StockIssue SET totalQuantity = ?, totalCost = ? WHERE issueId = ?', [totalQty, money(totalCents), issueId], conn);
  return { totalQuantity: totalQty, totalCost: totalCents / 100 };
}

async function post(conn, actor, issue) {
  const details = await query(
    `SELECT d.editionId, d.quantity, d.locationId, e.isbn, w.title FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId
      WHERE d.issueId = ? ORDER BY d.editionId`,
    [issue.issueId],
    conn,
  );
  for (const d of details) {
    const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
    if (!inv) throw unprocessable(`Thiếu dòng Inventory cho "${d.title}"`, 'INVENTORY_MISSING');
    const available = inv.qtyOnHand - inv.qtyReserved;
    if (available < d.quantity)
      throw conflict(`"${d.title}" chỉ còn ${available} cuốn có thể xuất`, 'INSUFFICIENT_STOCK', { isbn: d.isbn, available, requested: d.quantity });
    const [loc] = d.locationId ? await query('SELECT * FROM Location WHERE locationId = ?', [d.locationId], conn) : [];
    await assertNotReserved(conn, loc, { editionId: d.editionId, quantity: d.quantity, title: d.title });
    await pickFrom(conn, actor, loc, { editionId: d.editionId, quantity: d.quantity, referenceType: MOVEMENT_REF.STOCK_ISSUE, referenceId: issue.issueId });
    const qtyAfter = inv.qtyOnHand - d.quantity;
    await query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [qtyAfter, d.editionId], conn);
    await recordMovement(conn, {
      editionId: d.editionId,
      type: MOVEMENT_TYPE.ISSUE,
      quantity: -d.quantity,
      qtyAfter,
      refType: MOVEMENT_REF.STOCK_ISSUE,
      refId: issue.issueId,
      reason: `${issue.reasonCode}${issue.note ? `: ${issue.note}` : ''}`.slice(0, 255),
      actor,
    });
  }
  const totals = await priceDetails(conn, issue.issueId);
  await query(`UPDATE StockIssue SET status = 'CONFIRMED', confirmedBy = ?, confirmedAt = NOW() WHERE issueId = ?`, [actor.staffId, issue.issueId], conn);
  await audit(conn, {
    actorId: actor.accountId,
    action: 'CONFIRM',
    entityType: 'STOCK_ISSUE',
    entityId: issue.issueId,
    oldValue: { status: 'DRAFT' },
    newValue: { status: 'CONFIRMED', ...totals },
  });
  return totals;
}

export async function createIssue(actor, { issueType, reasonCode, note, recipient, lines, confirm = true }) {
  const reason = reasonCode ?? ISSUE_REASONS_BY_TYPE[issueType][0];
  if (!ISSUE_REASONS_BY_TYPE[issueType].includes(reason)) throw unprocessable('Lý do xuất không khớp loại phiếu', 'INVALID_REASON');
  if (issueType === ISSUE_TYPE.DISPOSAL && !note) throw unprocessable('Xuất hủy cần ghi chú chi tiết', 'NOTE_REQUIRED');
  const needApproval = (await isOn('STOCK_ISSUE_REQUIRE_APPROVAL')) && actor.role !== ROLE.ADMIN;
  return withTx(async (conn) => {
    const { resolved, errors } = await resolveLines(
      conn,
      lines.map((l) => ({ editionId: l.editionId, isbn: l.isbn, sku: l.sku, quantity: l.quantity })),
      { needCost: false, allowDiscontinued: true },
    );
    if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
    const issueId = uuid(),
      issueCode = datedCode('XK');
    await query(
      'INSERT INTO StockIssue (issueId, issueCode, issueType, reasonCode, note, recipient, createdBy) VALUES (?,?,?,?,?,?,?)',
      [issueId, issueCode, issueType, reason, note ?? null, recipient ?? null, actor.staffId],
      conn,
    );
    for (const [i, r] of resolved.entries()) {
      const loc = await resolveLocation(conn, lines[i]);
      await query(
        'INSERT INTO StockIssueDetail (detailId, issueId, editionId, quantity, locationId) VALUES (?,?,?,?,?)',
        [uuid(), issueId, r.editionId, r.quantity, loc?.locationId ?? null],
        conn,
      );
    }
    const issue = { issueId, issueCode, issueType, reasonCode: reason, note: note ?? null };
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'STOCK_ISSUE',
      entityId: issueId,
      newValue: { issueCode, issueType, reasonCode: reason },
      reason: note,
    });
    const posted = confirm && !needApproval;
    const totals = posted ? await post(conn, actor, issue) : await priceDetails(conn, issueId);
    return { issueId, issueCode, issueType, reasonCode: reason, status: posted ? VOUCHER_STATUS.CONFIRMED : VOUCHER_STATUS.DRAFT, ...totals };
  });
}

export async function confirmIssue(actor, issueId) {
  const needApproval = (await isOn('STOCK_ISSUE_REQUIRE_APPROVAL')) && actor.role !== ROLE.ADMIN;
  if (needApproval && !actor.perms.has('inventory.approve')) throw forbidden('Cần quyền duyệt kho để xác nhận phiếu xuất', 'PERMISSION_DENIED');
  return withTx(async (conn) => {
    const issue = await lockIssue(conn, issueId);
    if (issue.status !== VOUCHER_STATUS.DRAFT) throw conflict('Phiếu xuất kho đã được xác nhận hoặc đã hủy', 'ISSUE_NOT_CONFIRMABLE');
    if (needApproval && issue.createdBy === actor.staffId) throw forbidden('Người tạo phiếu không được tự xác nhận', 'SELF_APPROVAL');
    const totals = await post(conn, actor, issue);
    return { issueId, status: VOUCHER_STATUS.CONFIRMED, ...totals };
  });
}

export async function cancelIssue(actor, issueId, reason) {
  return withTx(async (conn) => {
    const issue = await lockIssue(conn, issueId);
    if (issue.status !== VOUCHER_STATUS.DRAFT) throw conflict('Chỉ hủy được phiếu xuất kho chưa xác nhận', 'ISSUE_NOT_CANCELLABLE');
    await query(`UPDATE StockIssue SET status = 'CANCELLED' WHERE issueId = ?`, [issueId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CANCEL',
      entityType: 'STOCK_ISSUE',
      entityId: issueId,
      oldValue: { status: 'DRAFT' },
      newValue: { status: 'CANCELLED' },
      reason,
    });
    return { issueId, status: VOUCHER_STATUS.CANCELLED };
  });
}
