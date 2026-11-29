import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { isoDateVN } from '../../utils/date.js';
import { VOUCHER_STATUS, MOVEMENT_TYPE, MOVEMENT_REF } from '../../constants.js';
import { recordMovement } from './movement.js';
import { toCents } from '../../utils/format.js';
import { resolveLines, money } from './lines.js';

async function lockReturn(conn, returnId) {
  const [r] = await query('SELECT * FROM SupplierReturn WHERE returnId = ? FOR UPDATE', [returnId], conn);
  if (!r) throw notFound('Không tìm thấy phiếu trả hàng NCC');
  return r;
}

export async function createReturn(actor, { supplierId, voucherId, reason, lines }) {
  return withTx(async (conn) => {
    const [sup] = await query('SELECT supplierId FROM Supplier WHERE supplierId = ? FOR SHARE', [supplierId], conn);
    if (!sup) throw notFound('Không tìm thấy nhà cung cấp');
    if (voucherId) {
      const [v] = await query('SELECT supplierId, status FROM ImportVoucher WHERE voucherId = ?', [voucherId], conn);
      if (!v) throw notFound('Không tìm thấy phiếu nhập');
      if (v.supplierId !== supplierId) throw unprocessable('Phiếu nhập thuộc nhà cung cấp khác', 'VOUCHER_SUPPLIER_MISMATCH');
      if (v.status !== VOUCHER_STATUS.CONFIRMED) throw unprocessable('Chỉ trừ nợ vào phiếu nhập đã xác nhận', 'VOUCHER_NOT_CONFIRMED');
    }
    const { resolved, errors } = await resolveLines(
      conn,
      lines.map((l) => ({ editionId: l.editionId, isbn: l.isbn, sku: l.sku, quantity: l.quantity })),
      { needCost: false, allowDiscontinued: true },
    );
    if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
    if (voucherId) {
      const sum = (rows) => new Map(rows.map((r) => [r.editionId, Number(r.qty)]));
      const received = sum(
        await query('SELECT editionId, SUM(quantity) AS qty FROM ImportVoucherDetail WHERE voucherId = ? GROUP BY editionId', [voucherId], conn),
      );
      const returned = sum(
        await query(
          `SELECT rd.editionId, SUM(rd.quantity) AS qty FROM SupplierReturnDetail rd JOIN SupplierReturn r ON r.returnId = rd.returnId
            WHERE r.voucherId = ? AND r.status <> 'CANCELLED' GROUP BY rd.editionId`,
          [voucherId],
          conn,
        ),
      );
      const bad = [];
      for (const r of resolved) {
        const got = received.get(r.editionId);
        if (got === undefined)
          bad.push({ isbn: r.isbn, title: r.title, code: 'RETURN_LINE_NOT_IN_VOUCHER', message: `"${r.title}" không có trong phiếu nhập này` });
        else if (r.quantity > got - (returned.get(r.editionId) ?? 0))
          bad.push({
            isbn: r.isbn,
            title: r.title,
            code: 'RETURN_EXCEEDS_RECEIVED',
            remaining: got - (returned.get(r.editionId) ?? 0),
            message: `"${r.title}" chỉ còn trả được ${got - (returned.get(r.editionId) ?? 0)} cuốn theo phiếu nhập này`,
          });
      }
      if (bad.length) throw unprocessable('Dòng trả vượt hoặc không thuộc phiếu nhập', 'INVALID_RETURN_LINES', bad);
    }
    const costs = new Map(
      (await query('SELECT editionId, costPrice FROM Edition WHERE editionId IN (?)', [resolved.map((r) => r.editionId)], conn)).map((e) => [
        e.editionId,
        Number(e.costPrice),
      ]),
    );
    if (voucherId) for (const [editionId, cost] of await voucherUnitCosts(conn, voucherId)) costs.set(editionId, cost);

    const returnId = uuid(),
      returnCode = datedCode('TH');
    await query(
      'INSERT INTO SupplierReturn (returnId, returnCode, supplierId, voucherId, reason, createdBy) VALUES (?,?,?,?,?,?)',
      [returnId, returnCode, supplierId, voucherId ?? null, reason, actor.staffId],
      conn,
    );
    let totalQty = 0,
      totalCents = 0;
    for (const [i, r] of resolved.entries()) {
      const cents = toCents(lines[i].unitCost ?? costs.get(r.editionId)),
        lineCents = r.quantity * cents;
      await query(
        'INSERT INTO SupplierReturnDetail (detailId, returnId, editionId, quantity, unitCost, lineTotal) VALUES (?,?,?,?,?,?)',
        [uuid(), returnId, r.editionId, r.quantity, money(cents), money(lineCents)],
        conn,
      );
      totalQty += r.quantity;
      totalCents += lineCents;
    }
    await query('UPDATE SupplierReturn SET totalQuantity = ?, totalAmount = ? WHERE returnId = ?', [totalQty, money(totalCents), returnId], conn);
    const totals = { totalQuantity: totalQty, totalAmount: totalCents / 100 };
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'SUPPLIER_RETURN',
      entityId: returnId,
      newValue: { returnCode, supplierId, ...totals },
      reason,
    });
    return { returnId, returnCode, status: VOUCHER_STATUS.DRAFT, ...totals };
  });
}

const voucherUnitCosts = async (conn, voucherId) =>
  new Map(
    (
      await query(
        `SELECT d.editionId,
                COALESCE((SELECT a.newUnitCost FROM CostAdjustment a WHERE a.detailId = d.detailId ORDER BY a.createdAt DESC, a.adjustmentId LIMIT 1), d.unitCost) AS unitCost
           FROM ImportVoucherDetail d WHERE d.voucherId = ?`,
        [voucherId],
        conn,
      )
    ).map((r) => [r.editionId, Number(r.unitCost)]),
  );

async function applyCredit(conn, r, actor) {
  const vouchers = r.voucherId
    ? await query(`SELECT * FROM ImportVoucher WHERE voucherId = ? AND status = 'CONFIRMED' FOR UPDATE`, [r.voucherId], conn)
    : await query(
        `SELECT * FROM ImportVoucher WHERE supplierId = ? AND status = 'CONFIRMED' AND totalAmount > paidAmount ORDER BY dueDate, importDate, voucherId FOR UPDATE`,
        [r.supplierId],
        conn,
      );
  let left = toCents(Number(r.totalAmount));
  for (const v of vouchers) {
    const take = Math.min(left, toCents(Number(v.totalAmount)) - toCents(Number(v.paidAmount)));
    if (take <= 0) continue;
    await query(
      'INSERT INTO SupplierPayment (paymentId, voucherId, supplierId, paidAt, amount, note, returnId, createdBy) VALUES (?,?,?,?,?,?,?,?)',
      [uuid(), v.voucherId, r.supplierId, isoDateVN(), money(take), `Trừ nợ do trả hàng ${r.returnCode}`, r.returnId, actor.staffId],
      conn,
    );
    await query('UPDATE ImportVoucher SET paidAmount = paidAmount + ? WHERE voucherId = ?', [money(take), v.voucherId], conn);
    left -= take;
  }
  const total = toCents(Number(r.totalAmount));
  return { creditApplied: (total - left) / 100, refundDue: left / 100 };
}

async function takeFromVoucherLots(conn, voucherId, editionId, quantity) {
  const lots = await query(
    'SELECT lotId, qtyRemaining FROM StockLot WHERE voucherId = ? AND editionId = ? AND qtyRemaining > 0 ORDER BY receivedAt, lotId FOR UPDATE',
    [voucherId, editionId],
    conn,
  );
  let left = quantity;
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.qtyRemaining, left);
    await query('UPDATE StockLot SET qtyRemaining = qtyRemaining - ? WHERE lotId = ?', [take, lot.lotId], conn);
    left -= take;
  }
}

export async function confirmReturn(actor, returnId) {
  return withTx(async (conn) => {
    const r = await lockReturn(conn, returnId);
    if (r.status !== VOUCHER_STATUS.DRAFT) throw conflict('Phiếu trả hàng đã được xác nhận hoặc đã hủy', 'RETURN_NOT_CONFIRMABLE');
    const details = await query(
      `SELECT d.editionId, d.quantity, e.isbn, w.title FROM SupplierReturnDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId
        WHERE d.returnId = ? ORDER BY d.editionId`,
      [returnId],
      conn,
    );
    for (const d of details) {
      const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ? FOR UPDATE', [d.editionId], conn);
      const available = inv.qtyOnHand - inv.qtyReserved;
      if (available < d.quantity)
        throw conflict(`"${d.title}" chỉ còn ${available} cuốn có thể trả`, 'INSUFFICIENT_STOCK', { isbn: d.isbn, available, requested: d.quantity });
      if (r.voucherId) await takeFromVoucherLots(conn, r.voucherId, d.editionId, d.quantity);
      const qtyAfter = inv.qtyOnHand - d.quantity;
      await query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [qtyAfter, d.editionId], conn);
      await recordMovement(conn, {
        editionId: d.editionId,
        type: MOVEMENT_TYPE.SUPPLIER_RETURN,
        quantity: -d.quantity,
        qtyAfter,
        refType: MOVEMENT_REF.SUPPLIER_RETURN,
        refId: returnId,
        reason: r.reason,
        actor,
      });
    }
    const credit = await applyCredit(conn, r, actor);
    await query(
      `UPDATE SupplierReturn SET status = 'CONFIRMED', creditApplied = ?, refundDue = ?, confirmedBy = ?, confirmedAt = NOW() WHERE returnId = ?`,
      [credit.creditApplied, credit.refundDue, actor.staffId, returnId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CONFIRM',
      entityType: 'SUPPLIER_RETURN',
      entityId: returnId,
      oldValue: { status: 'DRAFT' },
      newValue: { status: 'CONFIRMED', ...credit },
    });
    return { returnId, status: VOUCHER_STATUS.CONFIRMED, totalAmount: Number(r.totalAmount), ...credit };
  });
}

export async function cancelReturn(actor, returnId, reason) {
  return withTx(async (conn) => {
    const r = await lockReturn(conn, returnId);
    if (r.status !== VOUCHER_STATUS.DRAFT) throw conflict('Chỉ hủy được phiếu trả hàng chưa xác nhận', 'RETURN_NOT_CANCELLABLE');
    await query(`UPDATE SupplierReturn SET status = 'CANCELLED' WHERE returnId = ?`, [returnId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CANCEL',
      entityType: 'SUPPLIER_RETURN',
      entityId: returnId,
      oldValue: { status: 'DRAFT' },
      newValue: { status: 'CANCELLED' },
      reason,
    });
    return { returnId, status: VOUCHER_STATUS.CANCELLED };
  });
}

export async function recordRefund(actor, returnId, { amount, receivedAt, note }) {
  return withTx(async (conn) => {
    const r = await lockReturn(conn, returnId);
    if (r.status !== VOUCHER_STATUS.CONFIRMED) throw conflict('Chỉ ghi nhận hoàn tiền cho phiếu trả đã xác nhận', 'RETURN_NOT_CONFIRMED');
    const outstanding = toCents(Number(r.refundDue)) - toCents(Number(r.refundedAmount));
    const cents = toCents(amount);
    if (cents > outstanding)
      throw unprocessable(`Số tiền vượt phần NCC còn phải hoàn (${outstanding / 100})`, 'REFUND_EXCEEDS_DUE', { outstanding: outstanding / 100 });
    const refundId = uuid();
    await query(
      'INSERT INTO SupplierRefund (refundId, returnId, supplierId, amount, receivedAt, note, createdBy) VALUES (?,?,?,?,?,?,?)',
      [refundId, returnId, r.supplierId, money(cents), receivedAt ?? isoDateVN(), note ?? null, actor.staffId],
      conn,
    );
    await query('UPDATE SupplierReturn SET refundedAmount = refundedAmount + ? WHERE returnId = ?', [money(cents), returnId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'REFUND_RECEIVED',
      entityType: 'SUPPLIER_RETURN',
      entityId: returnId,
      oldValue: { refundedAmount: Number(r.refundedAmount) },
      newValue: { refundedAmount: (toCents(Number(r.refundedAmount)) + cents) / 100, refundId },
    });
    return { refundId, returnId, refundedAmount: (toCents(Number(r.refundedAmount)) + cents) / 100, outstanding: (outstanding - cents) / 100 };
  });
}
