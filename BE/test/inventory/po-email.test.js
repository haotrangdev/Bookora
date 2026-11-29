import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid, rnd } from '../helpers.js';
import { createAutoPurchaseOrders, recomputeStockLevels, renderPurchaseOrderEmail, runInventoryJobs } from '../../src/modules/inventory/inventory.jobs.js';
import { computeStockLevels } from '../../src/modules/inventory/costing.js';
import { invalidateParams } from '../../src/lib/params.js';

const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
const resetParams = async () => {
  await setParam('PO_AUTO_EMAIL', '1');
  await setParam('MINSTOCK_AUTO', '1');
  await setParam('MIN_STOCK_FLOOR', '0');
  await setParam('MIN_STOCK_CAP', '0');
  await setParam('PO_AUTO_MAX_VALUE', '0');
};
const mkSupplier = async (name, email) => {
  const r = await api('POST', '/api/suppliers', {
    token: ctx.staffToken,
    body: { name: `${name} ${rnd}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays: 5, email },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.supplierId;
};
const lowEdition = async (title, supplierId) => {
  const ed = await mkEdition(title, 100000, 0);
  await query(
    `UPDATE Inventory SET minStockLevel = 10, minStockOverridden = 1, reorderQty = 25, reorderOverridden = 1, defaultSupplierId = ?, supplierOverridden = 1 WHERE editionId = ?`,
    [supplierId, ed],
  );
  return ed;
};
const emailsFor = (to) => query(`SELECT * FROM EmailOutbox WHERE toEmail = ? ORDER BY createdAt`, [to]);

before(setup);
after(teardown);
afterEach(resetParams);

test('hàm thuần: kẹp tồn tối thiểu trong [floor, cap], cap = 0 là không trần, sàn thắng trần', () => {
  const base = { sold: 30, days: 30, leadTimeDays: 10, safetyStock: 2, horizonDays: 30 };
  assert.equal(computeStockLevels(base).minStockLevel, 12);
  assert.equal(computeStockLevels({ ...base, cap: 5 }).minStockLevel, 5);
  assert.equal(computeStockLevels({ ...base, floor: 20 }).minStockLevel, 20);
  assert.equal(computeStockLevels({ ...base, floor: 8, cap: 5 }).minStockLevel, 8);
  assert.equal(computeStockLevels({ ...base, cap: 0 }).minStockLevel, 12);
  assert.equal(computeStockLevels({ ...base, sold: 0 }).minStockLevel, 0, 'không bán được cuốn nào thì không giữ tồn an toàn');
  assert.equal(computeStockLevels({ ...base, cap: 5 }).reorderQty, 30, 'số lượng đặt vẫn theo nhu cầu, tối thiểu bằng mức đã kẹp');
});

test('nội dung email liệt kê mã phiếu, từng dòng và tổng số cuốn', () => {
  const body = renderPurchaseOrderEmail({
    poCode: 'PO123',
    supplierName: 'NCC X',
    lines: [
      { title: 'Sách A', isbn: '978', qty: 3 },
      { title: 'Sách B', isbn: '979', qty: 4 },
    ],
  });
  assert.match(body, /PO123/);
  assert.match(body, /Sách A - ISBN 978 - SL: 3/);
  assert.match(body, /2 đầu sách, tổng 7 cuốn/);
});

test('đơn tự động gửi email cho NCC có email, một email gộp mọi dòng, chạy lại không gửi trùng', async () => {
  const mail = `ncc_${rnd}_a@example.com`;
  const sup = await mkSupplier('NCC email', mail);
  const [e1, e2] = [await lowEdition('Sách email 1', sup), await lowEdition('Sách email 2', sup)];
  await createAutoPurchaseOrders();
  const po = await query(`SELECT purchaseOrderId, poCode FROM PurchaseOrder WHERE supplierId = ?`, [sup]);
  assert.equal(po.length, 1);
  const mails = await emailsFor(mail);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].dedupeKey, `po:${po[0].purchaseOrderId}`);
  assert.match(mails[0].subject, new RegExp(po[0].poCode));
  for (const ed of [e1, e2]) {
    const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
    assert.match(mails[0].body, new RegExp(`ISBN ${isbn} - SL: 25`));
  }
  await createAutoPurchaseOrders();
  assert.equal((await emailsFor(mail)).length, 1);
});

test('không gửi email khi NCC không có email hoặc tắt PO_AUTO_EMAIL; phiếu vẫn được tạo', async () => {
  const noMail = await mkSupplier('NCC không email', null);
  await lowEdition('Sách không email', noMail);
  const off = `ncc_${rnd}_off@example.com`;
  const supOff = await mkSupplier('NCC tắt email', off);
  await lowEdition('Sách tắt email', supOff);
  await setParam('PO_AUTO_EMAIL', '0');
  await createAutoPurchaseOrders();
  assert.equal((await query('SELECT 1 FROM PurchaseOrder WHERE supplierId = ?', [noMail])).length, 1);
  assert.equal((await query('SELECT 1 FROM PurchaseOrder WHERE supplierId = ?', [supOff])).length, 1);
  assert.equal((await emailsFor(off)).length, 0);
});

test('MINSTOCK_AUTO = 0: job kho không tự tính lại tồn tối thiểu; bật lại thì tính', async () => {
  const sup = await mkSupplier('NCC tồn', null);
  const ed = await mkEdition('Sách tự chỉnh', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ?, minStockLevel = 7 WHERE editionId = ?', [sup, ed]);
  await query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (?,?, 'SALE', -300, 0)`, [uuid(), ed]);
  await setParam('MINSTOCK_AUTO', '0');
  await runInventoryJobs();
  assert.equal((await query('SELECT minStockLevel FROM Inventory WHERE editionId = ?', [ed]))[0].minStockLevel, 7);
  await setParam('MINSTOCK_AUTO', '1');
  await runInventoryJobs();
  assert.ok((await query('SELECT minStockLevel FROM Inventory WHERE editionId = ?', [ed]))[0].minStockLevel > 7);
});

test('MIN_STOCK_CAP và MIN_STOCK_FLOOR áp vào lần tự tính lại', async () => {
  const sup = await mkSupplier('NCC kẹp', null);
  const ed = await mkEdition('Sách kẹp tồn', 100000, 50);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [sup, ed]);
  await query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (?,?, 'SALE', -300, 0)`, [uuid(), ed]);
  const min = async () => (await query('SELECT minStockLevel FROM Inventory WHERE editionId = ?', [ed]))[0].minStockLevel;
  await setParam('MIN_STOCK_CAP', '15');
  await recomputeStockLevels({ editionId: ed });
  assert.equal(await min(), 15);
  await setParam('MIN_STOCK_CAP', '0');
  await setParam('MIN_STOCK_FLOOR', '500');
  await recomputeStockLevels({ editionId: ed });
  assert.equal(await min(), 500);
});

test('PO_AUTO_MAX_VALUE: dòng vượt trần giá trị không tự đặt, dòng nhỏ vẫn đặt', async () => {
  const sup = await mkSupplier('NCC trần', null);
  const small = await lowEdition('Sách trần nhỏ', sup);
  const big = await lowEdition('Sách trần lớn', sup);
  await query('UPDATE Edition SET costPrice = 10000 WHERE editionId = ?', [small]);
  await query('UPDATE Edition SET costPrice = 900000 WHERE editionId = ?', [big]);
  await query('UPDATE Inventory SET reorderQty = 5 WHERE editionId IN (?, ?)', [small, big]);
  await setParam('PO_AUTO_MAX_VALUE', '100000');
  await createAutoPurchaseOrders();
  const rows = await query(
    'SELECT d.editionId FROM PurchaseOrderDetail d JOIN PurchaseOrder po ON po.purchaseOrderId = d.purchaseOrderId WHERE po.supplierId = ?',
    [sup],
  );
  assert.deepEqual(
    rows.map((r) => r.editionId),
    [small],
  );
});
