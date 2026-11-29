import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const admin = () => ({ token: ctx.adminToken });
const staff = () => ({ token: ctx.staffToken });
const SKU = `MT${rnd}`.toUpperCase();
const isbn13 = () => {
  const d = '978609' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  let s = 0;
  for (let i = 0; i < 12; i++) s += +d[i] * (i % 2 ? 3 : 1);
  return d + ((10 - (s % 10)) % 10);
};
const create = (extra = {}) =>
  api('POST', '/api/admin/editions', {
    ...admin(),
    body: {
      isbn: isbn13(),
      title: `Sách SKU ${rnd}`,
      authors: ['TG'],
      categories: ['Test'],
      publisher: `NXB K ${rnd}`,
      format: 'Bìa mềm',
      listPrice: 90000,
      weightGram: 200,
      ...extra,
    },
  });
const skuOf = async (ed) => (await query('SELECT sku FROM Edition WHERE editionId = ?', [ed]))[0].sku;
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const voucher = (supplierId, line) =>
  api('POST', '/api/import-vouchers', { ...staff(), body: { supplierId, importDate: new Date().toISOString().slice(0, 10), confirm: true, lines: [line] } });
let ed, supplierId;

before(async () => {
  await setup();
  supplierId = (
    await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC sku ${rnd}`, phone: '0901234567', address: '1 Lê Lợi', leadTimeDays: 3 } })
  ).data.supplierId;
});
after(teardown);

test('tạo ấn bản không nhập SKU: tự sinh mã SP + 6 số, mỗi ấn bản một mã', async () => {
  const [a, b] = [await create(), await create()];
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.match(a.data.sku, /^SP\d{6}$/);
  assert.match(b.data.sku, /^SP\d{6}$/);
  assert.notEqual(a.data.sku, b.data.sku);
  assert.equal(await skuOf(a.data.editionId), a.data.sku);
  const blank = await create({ sku: '  ' });
  assert.equal(blank.status, 201);
  assert.match(blank.data.sku, /^SP\d{6}$/);
});

test('tạo ấn bản với SKU nhập tay: chuẩn hoá in hoa; trùng bị chặn; sai định dạng bị từ chối', async () => {
  const r = await create({ sku: ` ${SKU.toLowerCase()} ` });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.sku, SKU);
  ed = r.data.editionId;
  const dup = await create({ sku: SKU.toLowerCase() });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error.code, 'SKU_TAKEN');
  for (const bad of ['có dấu', 'a b', '-ab', 'X'.repeat(21), 'a/b']) assert.equal((await create({ sku: bad })).status, 400, bad);
});

test('sửa SKU qua PATCH /editions/:id/details: đổi được, trùng bị chặn, ghi audit', async () => {
  const other = await create();
  const next = `${SKU}-2`;
  const ok = await api('PATCH', `/api/admin/editions/${ed}/details`, { ...admin(), body: { sku: next.toLowerCase() } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.sku, next);
  assert.equal(await skuOf(ed), next);
  const dup = await api('PATCH', `/api/admin/editions/${ed}/details`, { ...admin(), body: { sku: other.data.sku } });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error.code, 'SKU_TAKEN');
  assert.equal((await api('PATCH', `/api/admin/editions/${ed}/details`, { ...admin(), body: { sku: '' } })).status, 400);
  assert.equal((await api('PATCH', `/api/admin/editions/${ed}/details`, { ...admin(), body: { sku: next } })).status, 200, 'giữ nguyên SKU của chính mình');
  const [log] = await query(
    `SELECT newValue FROM AuditLog WHERE entityType = 'EDITION' AND entityId = ? AND action = 'UPDATE_DETAILS' ORDER BY createdAt DESC LIMIT 1`,
    [ed],
  );
  assert.match(JSON.stringify(log.newValue), new RegExp(next));
});

test('sách đã có phát sinh kho thì không đổi SKU được, giữ nguyên SKU cũ vẫn hợp lệ', async () => {
  const e = await create();
  const sku = e.data.sku;
  const imp = await voucher(supplierId, { sku, quantity: 3, unitCost: 40000 });
  assert.equal(imp.status, 201, JSON.stringify(imp.data));
  const blocked = await api('PATCH', `/api/admin/editions/${e.data.editionId}/details`, { ...admin(), body: { sku: `${SKU}-NEW` } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'SKU_IN_USE');
  assert.equal(await skuOf(e.data.editionId), sku);
  const same = await api('PATCH', `/api/admin/editions/${e.data.editionId}/details`, { ...admin(), body: { sku: sku.toLowerCase() } });
  assert.equal(same.status, 200, JSON.stringify(same.data));
});

test('nhập sách NCC chưa từng bán: preview cảnh báo, nhập vẫn được và báo liên kết mới, lần sau không báo nữa', async () => {
  const e = await create();
  const sku = e.data.sku;
  const line = { sku, quantity: 2, unitCost: 30000 };
  const pv = await api('POST', '/api/import-vouchers/preview', { ...staff(), body: { supplierId, lines: [line] } });
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.equal(pv.data.warnings.length, 1);
  assert.equal(pv.data.warnings[0].code, 'SUPPLIER_NOT_LINKED');
  const first = await voucher(supplierId, line);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.newSupplierLinks.length, 1);
  const pv2 = await api('POST', '/api/import-vouchers/preview', { ...staff(), body: { supplierId, lines: [line] } });
  assert.equal(pv2.data.warnings.length, 0);
  const second = await voucher(supplierId, line);
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.newSupplierLinks, undefined);
});

test('chi tiết sách bản admin có SKU, bản công khai thì không', async () => {
  const [{ workId }] = await query('SELECT w.workId FROM Edition e JOIN Work w ON w.workId = e.workId WHERE e.editionId = ?', [ed]);
  const adminView = await api('GET', `/api/admin/books/${workId}`, admin());
  assert.equal(adminView.data.editions.find((e) => e.editionId === ed).sku, await skuOf(ed));
  const pub = await api('GET', `/api/books/${workId}`);
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.ok(pub.data.editions.every((e) => e.sku === undefined));
});

test('dòng phiếu nhập, xuất kho, kiểm kê tìm theo SKU (không phân biệt hoa thường); SKU lạ báo lỗi', async () => {
  const sku = await skuOf(ed);
  const inn = await voucher(supplierId, { sku: sku.toLowerCase(), quantity: 6, unitCost: 40000 });
  assert.equal(inn.status, 201, JSON.stringify(inn.data));
  assert.equal(await onHand(ed), 6);
  const out = await api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'INTERNAL', lines: [{ sku, quantity: 2 }] } });
  assert.equal(out.status, 201, JSON.stringify(out.data));
  assert.equal(await onHand(ed), 4);
  const detail = await api('GET', `/api/stock-issues/${out.data.issueId}`, staff());
  assert.equal(detail.data.details[0].sku, sku);
  const adj = await api('POST', '/api/inventory/adjustments', { ...staff(), body: { reason: 'Kiểm kê theo SKU', lines: [{ sku, actualQty: 3 }] } });
  assert.equal(adj.status, 201, JSON.stringify(adj.data));
  assert.equal(await onHand(ed), 3);
  const bad = await api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'INTERNAL', lines: [{ sku: 'KHONGCO', quantity: 1 }] } });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.details[0].code, 'EDITION_NOT_FOUND');
});

test('tìm và lọc theo SKU ở tồn kho, phiếu nhập, phiếu xuất, lô, vị trí', async () => {
  const sku = await skuOf(ed);
  const has = (r) =>
    assert.ok(
      r.data.items.some((x) => x.editionId === ed || x.sku === sku),
      JSON.stringify(r.data).slice(0, 200),
    );
  const inv = await api('GET', `/api/inventory?q=${sku.toLowerCase()}`, staff());
  assert.equal(inv.data.items.find((x) => x.editionId === ed).sku, sku);
  const v = await api('GET', `/api/import-vouchers?sku=${sku}`, staff());
  assert.equal(v.data.total, 1);
  const i = await api('GET', `/api/stock-issues?sku=${sku}`, staff());
  assert.equal(i.data.total, 1);
  has(await api('GET', `/api/lots?q=${sku}`, staff()));
  const none = await api('GET', `/api/import-vouchers?sku=KHONGCO`, staff());
  assert.equal(none.data.total, 0);
});

test('xác nhận phiếu nhập tự gắn NCC với ấn bản (SupplierEdition) kèm giá nhập đầu tiên, nhập lại không ghi đè', async () => {
  const fresh = await mkEdition('Sách gắn NCC', 100000, 0);
  const sku = await skuOf(fresh);
  const links = () => query('SELECT unitCost FROM SupplierEdition WHERE supplierId = ? AND editionId = ?', [supplierId, fresh]);
  assert.equal((await links()).length, 0);
  assert.equal((await voucher(supplierId, { sku, quantity: 5, unitCost: 41000 })).status, 201);
  const [first] = await links();
  assert.equal(Number(first.unitCost), 41000);
  assert.equal((await voucher(supplierId, { sku, quantity: 5, unitCost: 52000 })).status, 201);
  const after = await links();
  assert.equal(after.length, 1);
  assert.equal(Number(after[0].unitCost), 41000);
  const draft = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: new Date().toISOString().slice(0, 10), confirm: false, lines: [{ sku, quantity: 1, unitCost: 60000 }] },
  });
  assert.equal(draft.status, 201);
  assert.equal(Number((await links())[0].unitCost), 41000, 'phiếu nháp không đổi liên kết');
});
