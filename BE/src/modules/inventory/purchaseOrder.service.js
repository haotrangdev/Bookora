import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { notFound, conflict, unprocessable } from '../../utils/errors.js';
import { resolveLines } from './lines.js';
import { SUPPLIER_STATUS } from '../../constants.js';
import { draftVouchersOfPo } from './purchaseOrder.query.js';

export async function createPurchaseOrder(actor, { supplierId, lines }) {
  return withTx(async (conn) => {
    const [sup] = await query('SELECT status FROM Supplier WHERE supplierId = ? FOR SHARE', [supplierId], conn);
    if (!sup) throw notFound('Không tìm thấy nhà cung cấp');
    if (sup.status !== SUPPLIER_STATUS.ACTIVE) throw unprocessable('Nhà cung cấp đã ngừng hợp tác', 'SUPPLIER_INACTIVE');
    const { resolved, errors } = await resolveLines(conn, lines, { needCost: false });
    if (errors.length) throw unprocessable('Có dòng hàng không hợp lệ', 'INVALID_LINES', errors);
    const purchaseOrderId = uuid(),
      poCode = datedCode('PO');
    await query('INSERT INTO PurchaseOrder (purchaseOrderId, poCode, supplierId, isAuto) VALUES (?,?,?,FALSE)', [purchaseOrderId, poCode, supplierId], conn);
    for (const r of resolved) {
      await query(
        'INSERT INTO PurchaseOrderDetail (poDetailId, purchaseOrderId, editionId, qtyOrdered) VALUES (?,?,?,?)',
        [uuid(), purchaseOrderId, r.editionId, r.quantity],
        conn,
      );
    }
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'PURCHASE_ORDER',
      entityId: purchaseOrderId,
      newValue: { poCode, supplierId, lines: resolved.length },
    });
    return { purchaseOrderId, poCode, status: 'OPEN' };
  });
}

export async function cancelPurchaseOrder(actor, purchaseOrderId, reason) {
  return withTx(async (conn) => {
    const [po] = await query('SELECT status FROM PurchaseOrder WHERE purchaseOrderId = ? FOR UPDATE', [purchaseOrderId], conn);
    if (!po) throw notFound('Không tìm thấy phiếu đặt hàng');
    if (!['OPEN', 'PARTIALLY_RECEIVED'].includes(po.status)) throw conflict('Phiếu đặt hàng đã đóng', 'PO_NOT_OPEN');
    const drafts = await draftVouchersOfPo(conn, purchaseOrderId);
    if (drafts.length) throw conflict(`Còn phiếu nhập nháp gắn với phiếu đặt hàng: ${drafts.join(', ')}`, 'PO_HAS_DRAFT_VOUCHERS', { vouchers: drafts });
    await query(`UPDATE PurchaseOrder SET status = 'CANCELLED', closedAt = NOW() WHERE purchaseOrderId = ?`, [purchaseOrderId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CANCEL',
      entityType: 'PURCHASE_ORDER',
      entityId: purchaseOrderId,
      oldValue: { status: po.status },
      newValue: { status: 'CANCELLED' },
      reason,
    });
    return { purchaseOrderId, status: 'CANCELLED' };
  });
}

export async function shortClosePurchaseOrder(actor, purchaseOrderId, reason) {
  return withTx(async (conn) => {
    const [po] = await query('SELECT status FROM PurchaseOrder WHERE purchaseOrderId = ? FOR UPDATE', [purchaseOrderId], conn);
    if (!po) throw notFound('Không tìm thấy phiếu đặt hàng');
    if (po.status === 'OPEN') throw conflict('Phiếu chưa nhận hàng nào, hãy hủy phiếu thay vì đóng thiếu', 'PO_NOTHING_RECEIVED');
    if (po.status !== 'PARTIALLY_RECEIVED') throw conflict('Phiếu đặt hàng đã đóng', 'PO_NOT_OPEN');
    const drafts = await draftVouchersOfPo(conn, purchaseOrderId);
    if (drafts.length) throw conflict(`Còn phiếu nhập nháp gắn với phiếu đặt hàng: ${drafts.join(', ')}`, 'PO_HAS_DRAFT_VOUCHERS', { vouchers: drafts });
    const missing = await query(
      `SELECT e.isbn, d.qtyOrdered - d.qtyReceived AS outstanding FROM PurchaseOrderDetail d JOIN Edition e ON e.editionId = d.editionId
        WHERE d.purchaseOrderId = ? AND d.qtyReceived < d.qtyOrdered ORDER BY e.isbn`,
      [purchaseOrderId],
      conn,
    );
    await query(
      `UPDATE PurchaseOrder SET status = 'SHORT_CLOSED', closedAt = NOW(), closeReason = ? WHERE purchaseOrderId = ?`,
      [reason, purchaseOrderId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'SHORT_CLOSE',
      entityType: 'PURCHASE_ORDER',
      entityId: purchaseOrderId,
      oldValue: { status: po.status },
      newValue: { status: 'SHORT_CLOSED', missing: missing.map((m) => ({ isbn: m.isbn, outstanding: Number(m.outstanding) })) },
      reason,
    });
    return { purchaseOrderId, status: 'SHORT_CLOSED', missing: missing.map((m) => ({ isbn: m.isbn, outstanding: Number(m.outstanding) })) };
  });
}
