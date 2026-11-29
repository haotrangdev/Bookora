import { query, withTx } from '../../db.js';
import { soldSubquery } from './sold.sql.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { getInt, isOn } from '../../lib/params.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { computeStockLevels } from './costing.js';
import { datedCode } from '../../utils/security.js';
import { ymdVN } from '../../utils/date.js';
import { logger } from '../../lib/logger.js';
import { draftVouchersOfPo } from './purchaseOrder.query.js';

export async function recomputeStockLevels({ editionId, conn } = {}) {
  const days = await getInt('SALES_AVG_DAYS');
  const safetyStock = await getInt('SAFETY_STOCK_DEFAULT');
  const floor = Math.max(0, await getInt('MIN_STOCK_FLOOR'));
  const cap = Math.max(0, await getInt('MIN_STOCK_CAP'));
  const leadMap = new Map((await query('SELECT supplierId, leadTimeDays FROM Supplier', [], conn)).map((s) => [s.supplierId, s.leadTimeDays]));
  const rows = await query(
    `SELECT i.editionId, i.defaultSupplierId, i.supplierOverridden,
            ${soldSubquery('i.editionId', '?')} AS sold,
            (SELECT v.supplierId FROM ImportVoucher v
               JOIN ImportVoucherDetail d ON d.voucherId = v.voucherId
               JOIN Supplier s ON s.supplierId = v.supplierId
              WHERE d.editionId = i.editionId AND v.status = 'CONFIRMED' AND s.status = 'ACTIVE'
              ORDER BY v.confirmedAt DESC LIMIT 1) AS lastSupplierId
       FROM Inventory i
      WHERE NOT (i.minStockOverridden AND i.reorderOverridden AND i.supplierOverridden) ${editionId ? 'AND i.editionId = ?' : ''}`,
    editionId ? [days, editionId] : [days],
    conn,
  );
  for (const r of rows) {
    const supplierId = r.supplierOverridden ? r.defaultSupplierId : (r.lastSupplierId ?? r.defaultSupplierId);
    const leadTimeDays = leadMap.get(supplierId) ?? 7;
    const { minStockLevel, reorderQty } = computeStockLevels({ sold: Number(r.sold), days, leadTimeDays, safetyStock, horizonDays: days, floor, cap });
    await query(
      `UPDATE Inventory SET minStockLevel = IF(minStockOverridden, minStockLevel, ?),
                            reorderQty = IF(reorderOverridden, reorderQty, ?),
                            defaultSupplierId = IF(supplierOverridden, defaultSupplierId, COALESCE(?, defaultSupplierId))
        WHERE editionId = ?`,
      [minStockLevel, reorderQty, r.lastSupplierId ?? null, r.editionId],
      conn,
    );
  }
  return rows.length;
}

export function renderPurchaseOrderEmail({ poCode, supplierName, lines }) {
  const rows = lines.map((l, i) => `${i + 1}. ${l.title} - ISBN ${l.isbn} - SL: ${l.qty}`).join('\n');
  const total = lines.reduce((s, l) => s + l.qty, 0);
  return `Kính gửi ${supplierName},\n\nCửa hàng gửi đơn đặt hàng ${poCode} (${lines.length} đầu sách, tổng ${total} cuốn):\n\n${rows}\n\nVui lòng xác nhận khả năng cung ứng và thời gian giao. Xin cảm ơn.`;
}

async function queuePurchaseOrderEmail(conn, { purchaseOrderId, poCode, supplierId, lines }) {
  const [sup] = await query('SELECT name, email FROM Supplier WHERE supplierId = ?', [supplierId], conn);
  if (!sup?.email) return;
  const info = await query(
    `SELECT e.editionId, e.isbn, w.title FROM Edition e JOIN Work w ON w.workId = e.workId WHERE e.editionId IN (?)`,
    [lines.map((l) => l.editionId)],
    conn,
  );
  const byId = new Map(info.map((r) => [r.editionId, r]));
  const body = renderPurchaseOrderEmail({
    poCode,
    supplierName: sup.name,
    lines: lines.map((l) => ({ title: byId.get(l.editionId)?.title ?? '', isbn: byId.get(l.editionId)?.isbn ?? '', qty: l.qty })),
  });
  await enqueueEmail(conn, { dedupeKey: `po:${purchaseOrderId}`, to: sup.email, subject: `Đơn đặt hàng ${poCode}`, body });
}

export async function createAutoPurchaseOrders() {
  const stillNeeded = `NOT EXISTS (SELECT 1 FROM PurchaseOrderDetail d JOIN PurchaseOrder po ON po.purchaseOrderId = d.purchaseOrderId
                         WHERE d.editionId = ? AND po.status IN ('OPEN','PARTIALLY_RECEIVED') AND d.qtyReceived < d.qtyOrdered)`;
  const cands = await query(
    `SELECT i.editionId, i.defaultSupplierId AS supplierId
       FROM Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Supplier s ON s.supplierId = i.defaultSupplierId
      WHERE i.minStockLevel > 0 AND i.qtyAvailable < i.minStockLevel AND e.businessStatus <> 'DISCONTINUED' AND s.status = 'ACTIVE'
        AND NOT EXISTS (SELECT 1 FROM PurchaseOrderDetail d JOIN PurchaseOrder po ON po.purchaseOrderId = d.purchaseOrderId
                         WHERE d.editionId = i.editionId AND po.status IN ('OPEN','PARTIALLY_RECEIVED') AND d.qtyReceived < d.qtyOrdered)
      ORDER BY i.defaultSupplierId, i.editionId`,
  );
  const bySupplier = new Map();
  for (const c of cands) bySupplier.set(c.supplierId, [...(bySupplier.get(c.supplierId) || []), c.editionId]);

  const emailOn = await isOn('PO_AUTO_EMAIL');
  const maxValue = await getInt('PO_AUTO_MAX_VALUE');
  let created = 0;
  for (const [supplierId, editionIds] of bySupplier) {
    created += await withTx(async (conn) => {
      const lines = [];
      for (const editionId of editionIds) {
        const [inv] = await query(
          'SELECT i.qtyAvailable, i.minStockLevel, i.reorderQty, e.costPrice FROM Inventory i JOIN Edition e ON e.editionId = i.editionId WHERE i.editionId = ? FOR UPDATE',
          [editionId],
          conn,
        );
        const [{ ok }] = await query(`SELECT ${stillNeeded} AS ok`, [editionId], conn);
        if (!inv || !ok || inv.qtyAvailable >= inv.minStockLevel) continue;
        const qty = Math.max(inv.reorderQty ?? 0, inv.minStockLevel - inv.qtyAvailable, 1);
        const value = qty * Number(inv.costPrice);
        if (maxValue > 0 && value > maxValue) continue;
        lines.push({ editionId, qty, value });
      }
      if (maxValue > 0) {
        let total = 0;
        for (let i = 0; i < lines.length; i++) {
          total += lines[i].value;
          if (total > maxValue) lines.length = i;
        }
      }
      if (!lines.length) return 0;
      const purchaseOrderId = uuid(),
        poCode = datedCode('PO');
      await query('INSERT INTO PurchaseOrder (purchaseOrderId, poCode, supplierId, isAuto) VALUES (?,?,?,TRUE)', [purchaseOrderId, poCode, supplierId], conn);
      for (const l of lines)
        await query(
          'INSERT INTO PurchaseOrderDetail (poDetailId, purchaseOrderId, editionId, qtyOrdered) VALUES (?,?,?,?)',
          [uuid(), purchaseOrderId, l.editionId, l.qty],
          conn,
        );
      await audit(conn, {
        action: 'AUTO_CREATE',
        entityType: 'PURCHASE_ORDER',
        entityId: purchaseOrderId,
        newValue: { poCode, supplierId, lines: lines.length },
      });
      if (emailOn) await queuePurchaseOrderEmail(conn, { purchaseOrderId, poCode, supplierId, lines });
      return 1;
    });
  }
  return created;
}

async function autoClosePurchaseOrders() {
  const days = await getInt('PO_AUTO_CLOSE_DAYS');
  const stale = await query(`SELECT purchaseOrderId FROM PurchaseOrder WHERE status IN ('OPEN','PARTIALLY_RECEIVED') AND createdAt < NOW() - INTERVAL ? DAY`, [
    days,
  ]);
  let closed = 0;
  for (const { purchaseOrderId } of stale) {
    closed += await withTx(async (conn) => {
      const [po] = await query(`SELECT status FROM PurchaseOrder WHERE purchaseOrderId = ? FOR UPDATE`, [purchaseOrderId], conn);
      if (!po || !['OPEN', 'PARTIALLY_RECEIVED'].includes(po.status)) return 0;
      if ((await draftVouchersOfPo(conn, purchaseOrderId)).length) return 0;
      await query(`UPDATE PurchaseOrder SET status='AUTO_CLOSED', closedAt=NOW() WHERE purchaseOrderId=?`, [purchaseOrderId], conn);
      await audit(conn, { action: 'AUTO_CLOSE', entityType: 'PURCHASE_ORDER', entityId: purchaseOrderId, reason: `Quá ${days} ngày chưa nhận đủ` });
      return 1;
    });
  }
  return closed;
}

async function cancelStaleVoucherDrafts() {
  const days = await getInt('IMPORT_DRAFT_AUTO_CANCEL_DAYS');
  const stale = await query(`SELECT voucherId FROM ImportVoucher WHERE status='DRAFT' AND createdAt < NOW() - INTERVAL ? DAY`, [days]);
  for (const { voucherId } of stale) {
    await withTx(async (conn) => {
      const r = await query(`UPDATE ImportVoucher SET status='CANCELLED' WHERE voucherId=? AND status='DRAFT'`, [voucherId], conn);
      if (r.affectedRows === 1)
        await audit(conn, { action: 'AUTO_CANCEL', entityType: 'IMPORT_VOUCHER', entityId: voucherId, reason: `Quá ${days} ngày chưa xác nhận` });
    });
  }
  return stale.length;
}

async function sendLowStockDigest() {
  const rows = await query(
    `SELECT e.isbn, w.title, i.qtyAvailable, i.minStockLevel
       FROM Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId
      WHERE i.qtyAvailable < i.minStockLevel AND e.businessStatus <> 'DISCONTINUED'
      ORDER BY (i.minStockLevel - i.qtyAvailable) DESC LIMIT 100`,
  );
  if (!rows.length) return 0;
  const recipients = await query(`SELECT accountId, email FROM Account WHERE role IN ('STAFF','ADMIN') AND status = 'ACTIVE'`);
  const body =
    `Có ${rows.length} ấn bản dưới mức tồn tối thiểu:\n\n` +
    rows.map((r) => `- ${r.title} (ISBN ${r.isbn}): khả dụng ${r.qtyAvailable}, tối thiểu ${r.minStockLevel}`).join('\n');
  await withTx(async (conn) => {
    for (const r of recipients) {
      await enqueueEmail(conn, {
        dedupeKey: `low-stock:${ymdVN()}:${r.accountId}`,
        to: r.email,
        subject: `Cảnh báo tồn kho: ${rows.length} ấn bản dưới mức tối thiểu`,
        body,
      });
    }
  });
  return recipients.length;
}

export async function runInventoryJobs() {
  const steps = [
    ['recompute', async () => (await isOn('MINSTOCK_AUTO')) && recomputeStockLevels()],
    ['auto-po', createAutoPurchaseOrders],
    ['cancel-drafts', cancelStaleVoucherDrafts],
    ['auto-close-po', autoClosePurchaseOrders],
    ['low-stock-digest', sendLowStockDigest],
  ];
  for (const [name, run] of steps) await run().catch((e) => logger.error({ err: e, scope: `job:inventory:${name}` }, 'job lỗi'));
}
