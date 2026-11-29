import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid, rnd } from '../helpers.js';
import { runInventoryJobs, recomputeStockLevels } from '../../src/modules/inventory/inventory.jobs.js';
import { computeStockLevels } from '../../src/modules/inventory/costing.js';
import { ymdVN } from '../../src/utils/date.js';

let slowSupplier, fastSupplier, adminId, staffId;
const runInventoryJob = runInventoryJobs;
const inventory = async (editionId) => (await query('SELECT * FROM Inventory WHERE editionId = ?', [editionId]))[0];
const sell = (editionId, qty, daysAgo = 0) =>
  query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter, createdAt) VALUES (?,?, 'SALE', ?, 0, NOW() - INTERVAL ? DAY)`, [
    uuid(),
    editionId,
    -qty,
    daysAgo,
  ]);
const expected = (sold, leadTimeDays) => computeStockLevels({ sold, days: 30, leadTimeDays, safetyStock: 2, horizonDays: 30 });

async function mkSupplier(name, leadTimeDays) {
  const r = await api('POST', '/api/suppliers', {
    token: ctx.staffToken,
    body: { name: `${name} ${rnd}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays },
  });
  assert.equal(r.status, 201);
  return r.data.supplierId;
}
async function confirmedVoucher(supplierId, editionId) {
  const voucherId = uuid();
  await query(
    `INSERT INTO ImportVoucher (voucherId, voucherCode, supplierId, importDate, status, createdBy, confirmedAt) VALUES (?,?,?,CURDATE(),'CONFIRMED',?,NOW())`,
    [voucherId, `PN${rnd}${voucherId.slice(0, 6)}`, supplierId, staffId],
  );
  await query(`INSERT INTO ImportVoucherDetail (detailId, voucherId, editionId, quantity, unitCost, lineTotal) VALUES (?,?,?,10,1000,10000)`, [
    uuid(),
    voucherId,
    editionId,
  ]);
}

before(async () => {
  await setup();
  adminId = (await query('SELECT accountId FROM Account WHERE email = ?', [`ad_${rnd}@example.com`]))[0].accountId;
  staffId = (await query('SELECT staffId FROM Staff WHERE accountId = ?', [adminId]))[0].staffId;
  slowSupplier = await mkSupplier('NCC chậm', 10);
  fastSupplier = await mkSupplier('NCC nhanh', 2);
});
after(teardown);

test('tính lại tồn tối thiểu: theo doanh số trong cửa sổ ngày và thời gian giao của nhà cung cấp mặc định', async () => {
  const ed = await mkEdition('Sách tính tồn', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [slowSupplier, ed]);
  await sell(ed, 20);
  await sell(ed, 10, 5);
  await sell(ed, 500, 45);

  assert.equal(await recomputeStockLevels({ editionId: ed }), 1);
  const want = expected(30, 10);
  const row = await inventory(ed);
  assert.equal(row.minStockLevel, want.minStockLevel);
  assert.equal(row.reorderQty, want.reorderQty);
  assert.equal(row.defaultSupplierId, slowSupplier, 'chưa có phiếu nhập nào thì giữ nhà cung cấp mặc định');
});

test('tính lại tồn tối thiểu: nhà cung cấp của phiếu nhập đã xác nhận gần nhất trở thành mặc định và quyết định thời gian giao', async () => {
  const ed = await mkEdition('Sách đổi NCC', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [slowSupplier, ed]);
  await confirmedVoucher(fastSupplier, ed);
  await sell(ed, 60);

  await recomputeStockLevels({ editionId: ed });
  const row = await inventory(ed);
  const want = expected(60, 2);
  assert.equal(row.defaultSupplierId, fastSupplier);
  assert.equal(row.minStockLevel, want.minStockLevel);
  assert.equal(row.reorderQty, want.reorderQty);
});

test('tính lại tồn tối thiểu: giá trị đã bị ghi đè được giữ nguyên; ghi đè đủ ba cột thì bỏ qua cả dòng', async () => {
  const partial = await mkEdition('Sách ghi đè một phần', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ?, minStockLevel = 99, minStockOverridden = TRUE WHERE editionId = ?', [slowSupplier, partial]);
  await sell(partial, 30);
  await recomputeStockLevels({ editionId: partial });
  const p = await inventory(partial);
  assert.equal(p.minStockLevel, 99, 'tồn tối thiểu bị ghi đè không đổi');
  assert.equal(p.reorderQty, expected(30, 10).reorderQty, 'cột chưa ghi đè vẫn được tính lại');

  const locked = await mkEdition('Sách ghi đè hết', 100000, 50);
  await query(
    `UPDATE Inventory SET defaultSupplierId = ?, minStockLevel = 7, reorderQty = 8, minStockOverridden = TRUE, reorderOverridden = TRUE, supplierOverridden = TRUE WHERE editionId = ?`,
    [slowSupplier, locked],
  );
  await sell(locked, 30);
  assert.equal(await recomputeStockLevels({ editionId: locked }), 0);
  const l = await inventory(locked);
  assert.deepEqual([l.minStockLevel, l.reorderQty, l.defaultSupplierId], [7, 8, slowSupplier]);
});

const insertPo = (status, daysOld) => {
  const id = uuid();
  return query(`INSERT INTO PurchaseOrder (purchaseOrderId, poCode, supplierId, status, isAuto, createdAt) VALUES (?,?,?,?,FALSE, NOW() - INTERVAL ? DAY)`, [
    id,
    `PO${rnd}${id.slice(0, 6)}`,
    slowSupplier,
    status,
    daysOld,
  ]).then(() => id);
};
const insertVoucher = (status, daysOld) => {
  const id = uuid();
  return query(
    `INSERT INTO ImportVoucher (voucherId, voucherCode, supplierId, importDate, status, createdBy, createdAt) VALUES (?,?,?,CURDATE(),?,?, NOW() - INTERVAL ? DAY)`,
    [id, `PN${rnd}${id.slice(0, 6)}`, slowSupplier, status, staffId, daysOld],
  ).then(() => id);
};
const poRow = async (id) => (await query('SELECT status, closedAt FROM PurchaseOrder WHERE purchaseOrderId = ?', [id]))[0];
const voucherStatus = async (id) => (await query('SELECT status FROM ImportVoucher WHERE voucherId = ?', [id]))[0].status;
const auditCount = async (action, entityId) => (await query('SELECT COUNT(*) AS n FROM AuditLog WHERE action = ? AND entityId = ?', [action, entityId]))[0].n;

test('job kho: tự đóng phiếu đặt hàng quá hạn và tự hủy phiếu nhập nháp quá hạn, ghi nhật ký; không đụng phiếu còn hạn hay đã hoàn tất', async () => {
  const staleOpen = await insertPo('OPEN', 40);
  const stalePartial = await insertPo('PARTIALLY_RECEIVED', 31);
  const freshOpen = await insertPo('OPEN', 5);
  const oldReceived = await insertPo('RECEIVED', 90);
  const staleDraft = await insertVoucher('DRAFT', 40);
  const freshDraft = await insertVoucher('DRAFT', 5);
  const oldConfirmed = await insertVoucher('CONFIRMED', 90);

  await runInventoryJob();

  for (const id of [staleOpen, stalePartial]) {
    const po = await poRow(id);
    assert.equal(po.status, 'AUTO_CLOSED');
    assert.ok(po.closedAt);
    assert.equal(await auditCount('AUTO_CLOSE', id), 1);
  }
  assert.equal((await poRow(freshOpen)).status, 'OPEN');
  assert.equal((await poRow(oldReceived)).status, 'RECEIVED');

  assert.equal(await voucherStatus(staleDraft), 'CANCELLED');
  assert.equal(await auditCount('AUTO_CANCEL', staleDraft), 1);
  assert.equal(await voucherStatus(freshDraft), 'DRAFT');
  assert.equal(await voucherStatus(oldConfirmed), 'CONFIRMED');

  await runInventoryJob();
  assert.equal(await auditCount('AUTO_CLOSE', staleOpen), 1);
  assert.equal(await auditCount('AUTO_CANCEL', staleDraft), 1);
});

test('job kho: email cảnh báo tồn thấp gửi cho nhân viên/quản trị, liệt kê ấn bản thiếu hàng và chỉ một lần mỗi ngày', async () => {
  const ed = await mkEdition('Sách sắp hết', 100000, 1);
  const isbn = (await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]))[0].isbn;
  await query('UPDATE Inventory SET minStockLevel = 5, minStockOverridden = TRUE WHERE editionId = ?', [ed]);
  const key = `low-stock:${ymdVN()}:${adminId}`;
  await query('DELETE FROM EmailOutbox WHERE dedupeKey = ?', [key]);

  await runInventoryJob();
  await runInventoryJob();

  const mails = await query('SELECT toEmail, subject, body, status FROM EmailOutbox WHERE dedupeKey = ?', [key]);
  assert.equal(mails.length, 1, 'dedupeKey theo ngày + người nhận nên không gửi trùng');
  assert.equal(mails[0].toEmail, `ad_${rnd}@example.com`);
  assert.match(mails[0].subject, /Cảnh báo tồn kho/);
  assert.ok(mails[0].body.includes(isbn), 'thân thư liệt kê ấn bản dưới mức tối thiểu');
  assert.match(mails[0].body, /khả dụng 1, tối thiểu 5/);
});

test('tính lại tồn tối thiểu: lượng bán đã trừ hàng trả (trả quầy, đơn về kho); trả nhiều hơn bán thì về 0', async () => {
  const move = (editionId, type, qty) =>
    query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (?,?,?,?,0)`, [uuid(), editionId, type, qty]);
  const ed = await mkEdition('Sách có hàng trả', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [slowSupplier, ed]);
  await sell(ed, 20);
  await move(ed, 'RETURN', 5);
  await move(ed, 'RETURN_TO_WAREHOUSE', 3);
  await recomputeStockLevels({ editionId: ed });
  const want = expected(12, 10);
  const row = await inventory(ed);
  assert.equal(row.minStockLevel, want.minStockLevel);
  assert.equal(row.reorderQty, want.reorderQty);

  const only = await mkEdition('Sách chỉ có trả', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [slowSupplier, only]);
  await move(only, 'RETURN', 4);
  await recomputeStockLevels({ editionId: only });
  assert.equal((await inventory(only)).minStockLevel, expected(0, 10).minStockLevel);

  await query('UPDATE Inventory SET qtyOnHand = 0 WHERE editionId = ?', [ed]);
  const f = await api('GET', '/api/inventory/forecast?limit=500', { token: ctx.staffToken });
  assert.equal(f.status, 200);
  assert.equal(f.data.items.find((i) => i.editionId === ed).sold, 12);
});
