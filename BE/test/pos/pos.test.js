import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, inv, placeOrder, newCustomer, query } from '../helpers.js';

before(setup);
after(teardown);

const sale = (lines, token = ctx.staffToken) => api('POST', '/api/staff/pos/sales', { token, body: { paymentMethod: 'CASH', lines } });

test('bán tại quầy: trừ tồn ngay, ghi nhật ký SALE; hủy hóa đơn cộng lại đúng một lần', async () => {
  const id = await mkEdition('Sách quầy', 70000, 10);
  const r = await sale([{ editionId: id, quantity: 3 }]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(Number(r.data.totalAmount), 210000);
  assert.equal((await inv(id)).qtyOnHand, 7);
  const [m] = await query(`SELECT * FROM StockMovement WHERE referenceId = ? AND movementType = 'SALE'`, [r.data.saleId]);
  assert.equal(m.quantity, -3);
  assert.equal(m.qtyAfter, 7);
  const v = await api('POST', `/api/staff/pos/sales/${r.data.saleId}/void`, { token: ctx.staffToken, body: { reason: 'Nhập sai' } });
  assert.equal(v.status, 200);
  assert.equal((await inv(id)).qtyOnHand, 10);
  assert.equal((await api('POST', `/api/staff/pos/sales/${r.data.saleId}/void`, { token: ctx.staffToken, body: { reason: 'Nhập sai' } })).status, 409);
  assert.equal((await inv(id)).qtyOnHand, 10);
});

test('bán tại quầy: chặn khi vượt tồn khả dụng (đã trừ phần giữ cho đơn online), không trừ gì khi lỗi', async () => {
  const id = await mkEdition('Sách giữ online', 80000, 5);
  await placeOrder('COD', { qty: 3, editionId: id });
  const bad = await sale([{ editionId: id, quantity: 3 }]);
  assert.equal(bad.status, 409);
  assert.equal(bad.data.error.code, 'INSUFFICIENT_STOCK');
  assert.equal(bad.data.error.details.available, 2);
  assert.ok('incoming' in bad.data.error.details);
  assert.equal((await inv(id)).qtyOnHand, 5);
  assert.equal((await sale([{ editionId: id, quantity: 2 }])).status, 201);
  assert.equal((await sale([{ editionId: id, quantity: 1 }])).status, 409);
});

test('bán tại quầy: tra theo ISBN, khách không được dùng', async () => {
  const id = await mkEdition('Sách tra cứu', 60000, 4);
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [id]);
  const l = await api('GET', `/api/staff/pos/lookup?isbn=${isbn}`, { token: ctx.staffToken });
  assert.equal(l.status, 200);
  assert.equal(l.data.qtyAvailable, 4);
  assert.equal((await sale([{ isbn, quantity: 1 }])).status, 201);
});

test('bán tại quầy: tìm theo tên/ISBN chỉ trả sách giấy đang bán, kèm tồn khả dụng', async () => {
  const id = await mkEdition('Sách tìm nhanh quầy', 55000, 6);
  const byTitle = await api('GET', '/api/staff/pos/search?q=tìm nhanh quầy', { token: ctx.staffToken });
  assert.equal(byTitle.status, 200);
  const hit = byTitle.data.find((x) => x.editionId === id);
  assert.equal(Number(hit.price), 55000);
  assert.equal(hit.qtyAvailable, 6);
  assert.equal(Number(hit.listPrice), 55000);
  const byIsbn = await api('GET', `/api/staff/pos/search?q=${hit.isbn.slice(0, 10)}`, { token: ctx.staffToken });
  assert.ok(byIsbn.data.some((x) => x.editionId === id));
  assert.equal((await api('GET', '/api/staff/pos/search')).status, 401);
});

test('bán tại quầy: nhân viên thu ngân tìm khách theo tên để gắn hóa đơn', async () => {
  const c = await newCustomer('quay');
  const [row] = await query('SELECT fullName FROM Customer WHERE customerId = ?', [c.customerId]);
  const r = await api('GET', `/api/staff/pos/customers?q=${encodeURIComponent(row.fullName)}`, { token: ctx.staffToken });
  assert.equal(r.status, 200);
  assert.ok(r.data.some((x) => x.customerId === c.customerId));
  assert.equal((await api('GET', '/api/staff/pos/customers?q=a', { token: ctx.staffToken })).status, 400);
});

test('bán tại quầy: hóa đơn gắn khách trả về tên khách', async () => {
  const c = await newCustomer('hoadon');
  const id = await mkEdition('Sách hóa đơn khách', 100000, 5);
  const r = await api('POST', '/api/staff/pos/sales', {
    token: ctx.staffToken,
    body: { paymentMethod: 'CASH', customerId: c.customerId, lines: [{ editionId: id, quantity: 1 }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.customerName, 'Khách hoadon');
});

test('bán tại quầy: các sách thuộc combo đang mở được giảm theo giá combo', async () => {
  const a = await mkEdition('Quầy combo A', 100000, 5);
  const b = await mkEdition('Quầy combo B', 150000, 5);
  const bundle = await api('POST', '/api/admin/bundles', {
    token: ctx.adminToken,
    body: {
      name: 'Combo quầy',
      bundlePrice: 200000,
      items: [
        { editionId: a, quantity: 1 },
        { editionId: b, quantity: 1 },
      ],
    },
  });
  assert.equal(bundle.status, 201, JSON.stringify(bundle.data));
  const r = await api('POST', '/api/staff/pos/sales', {
    token: ctx.staffToken,
    body: {
      paymentMethod: 'CASH',
      lines: [
        { editionId: a, quantity: 1 },
        { editionId: b, quantity: 1 },
      ],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(Number(r.data.totalAmount), 200000);
  assert.equal(Number(r.data.discountAmount), 50000);
  await api('PATCH', `/api/admin/bundles/${bundle.data.bundleId}`, { token: ctx.adminToken, body: { status: 'INACTIVE' } });
});

test('trả một phần hóa đơn: cộng tồn đúng số cuốn, hoàn tiền theo dòng, trả nốt thì tổng hoàn = tổng thu, không hủy được nữa', async () => {
  const a = await mkEdition('Sách trả một phần A', 70000, 10);
  const b = await mkEdition('Sách trả một phần B', 50000, 10);
  const r = await sale([
    { editionId: a, quantity: 2 },
    { editionId: b, quantity: 1 },
  ]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(Number(r.data.totalAmount), 190000);
  const url = `/api/staff/pos/sales/${r.data.saleId}/return`;
  const first = await api('POST', url, { token: ctx.staffToken, body: { reason: 'Khách đổi ý', lines: [{ editionId: a, quantity: 1 }] } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.returnedAmount, 70000);
  assert.equal((await inv(a)).qtyOnHand, 9);
  const over = await api('POST', url, { token: ctx.staffToken, body: { reason: 'Quá số lượng', lines: [{ editionId: a, quantity: 2 }] } });
  assert.equal(over.status, 409);
  assert.equal(over.data.error.code, 'RETURN_QTY_EXCEEDED');
  assert.equal(
    (await api('POST', `/api/staff/pos/sales/${r.data.saleId}/void`, { token: ctx.staffToken, body: { reason: 'Hủy' } })).data.error.code,
    'SALE_HAS_RETURNS',
  );
  const rest = await api('POST', url, {
    token: ctx.staffToken,
    body: {
      reason: 'Trả nốt',
      lines: [
        { editionId: a, quantity: 1 },
        { editionId: b, quantity: 1 },
      ],
    },
  });
  assert.equal(rest.status, 200);
  assert.equal(rest.data.returnedAmount, 190000);
  assert.equal((await inv(a)).qtyOnHand, 10);
  assert.equal((await inv(b)).qtyOnHand, 10);
});

test('trả một phần: tiền hoàn giảm giá combo theo tỷ lệ giá trị dòng (hàm thuần)', async () => {
  const { lineReturnAmount } = await import('../../src/modules/pos/pos.service.js');
  const ctxSale = { discountAmount: 20000, gross: 200000 };
  assert.equal(lineReturnAmount({ unitPrice: 60000, quantity: 2, lineTotal: 120000 }, 1, ctxSale), 54000);
  assert.equal(lineReturnAmount({ unitPrice: 60000, quantity: 2, lineTotal: 120000 }, 2, ctxSale), 108000);
  assert.equal(lineReturnAmount({ unitPrice: 80000, quantity: 1, lineTotal: 80000 }, 1, { discountAmount: 0, gross: 80000 }), 80000);
});

test('bán tại quầy: dòng trùng ấn bản (theo id và theo ISBN) được gộp, tồn kiểm trên tổng', async () => {
  const id = await mkEdition('Sách trùng dòng', 50000, 3);
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [id]);
  const bad = await sale([
    { editionId: id, quantity: 2 },
    { isbn, quantity: 2 },
  ]);
  assert.equal(bad.status, 409, JSON.stringify(bad.data));
  assert.equal(bad.data.error.code, 'INSUFFICIENT_STOCK');
  assert.equal((await inv(id)).qtyOnHand, 3);
  const ok = await sale([
    { editionId: id, quantity: 1 },
    { isbn, quantity: 1 },
  ]);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(Number(ok.data.totalAmount), 100000);
  assert.equal((await inv(id)).qtyOnHand, 1);
  assert.equal((await query('SELECT COUNT(*) AS n FROM PosSaleItem WHERE saleId = ?', [ok.data.saleId]))[0].n, 1);
});

test('bán tại quầy dùng chung hạn mức flash sale với đơn online: vượt suất bị chặn, bán trong suất được đếm, hủy hóa đơn trả lại suất', async () => {
  const e = await mkEdition('Sách KM quầy', 100000, 20);
  const iso = (ms) => new Date(Date.now() + ms).toISOString();
  const create = await api('POST', '/api/admin/promotions', {
    token: ctx.adminToken,
    body: {
      name: `KM quầy ${e.slice(0, 5)}`,
      scopeType: 'EDITION',
      discountType: 'PERCENT',
      discountValue: 30,
      startAt: iso(-3600_000),
      endAt: iso(86400_000),
      targets: [e],
      maxQty: 3,
    },
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const over = await sale([{ editionId: e, quantity: 4 }]);
  assert.equal(over.status, 409, JSON.stringify(over.data));
  assert.equal(over.data.error.code, 'PROMO_QUOTA_EXCEEDED');
  assert.equal((await inv(e)).qtyOnHand, 20);
  const ok = await sale([{ editionId: e, quantity: 2 }]);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(Number(ok.data.totalAmount), 140000);
  assert.equal((await query('SELECT promotionId FROM PosSaleItem WHERE saleId = ?', [ok.data.saleId]))[0].promotionId, create.data.promotionId);
  assert.equal((await sale([{ editionId: e, quantity: 2 }])).data.error.code, 'PROMO_QUOTA_EXCEEDED');
  await api('POST', `/api/staff/pos/sales/${ok.data.saleId}/void`, { token: ctx.staffToken, body: { reason: 'Nhập sai' } });
  assert.equal((await sale([{ editionId: e, quantity: 3 }])).status, 201);
});

test('trả hàng hóa đơn có khách và khách vãng lai: hoàn đúng số tiền trả', async () => {
  const c = await newCustomer('trahang');
  const a = await mkEdition('Sách điểm A', 500000, 5);
  const b = await mkEdition('Sách điểm B', 500000, 5);
  const r = await api('POST', '/api/staff/pos/sales', {
    token: ctx.staffToken,
    body: {
      paymentMethod: 'CASH',
      customerId: c.customerId,
      lines: [
        { editionId: a, quantity: 1 },
        { editionId: b, quantity: 1 },
      ],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const back = await api('POST', `/api/staff/pos/sales/${r.data.saleId}/return`, {
    token: ctx.staffToken,
    body: { reason: 'Trả một nửa', lines: [{ editionId: a, quantity: 1 }] },
  });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(back.data.returnedAmount, 500000);
  const walkIn = await sale([{ editionId: b, quantity: 1 }]);
  assert.equal(walkIn.status, 201);
  const walkBack = await api('POST', `/api/staff/pos/sales/${walkIn.data.saleId}/return`, {
    token: ctx.staffToken,
    body: { reason: 'Trả', lines: [{ editionId: b, quantity: 1 }] },
  });
  assert.equal(walkBack.status, 200, JSON.stringify(walkBack.data));
});
