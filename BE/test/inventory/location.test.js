import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const placed = async (ed, code) =>
  Number(
    (
      await query(
        'SELECT COALESCE(SUM(s.qty),0) AS q FROM LocationStock s JOIN Location l ON l.locationId = s.locationId WHERE s.editionId = ? AND l.code = ?',
        [ed, code],
      )
    )[0].q,
  );
const move = (body) => api('POST', '/api/locations/transfers', { ...staff(), body });
let ed, isbn, supplierId;
const A = `A1-${rnd}`,
  B = `B2-${rnd}`;

before(async () => {
  await setup();
  ed = await mkEdition('Sách vị trí', 100000, 10);
  [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
  supplierId = (await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC vt ${rnd}`, phone: '0901234567', address: '1 Lê Lợi', leadTimeDays: 3 } }))
    .data.supplierId;
});
after(teardown);

test('tạo vị trí; mã trùng bị chặn', async () => {
  for (const code of [A, B]) {
    const r = await api('POST', '/api/locations', { ...staff(), body: { code, zone: `Khu ${rnd}`, shelf: code.split('-')[0], bin: '01' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  assert.equal((await api('POST', '/api/locations', { ...staff(), body: { code: A } })).status, 409);
});

test('xếp hàng chưa có vị trí vào kệ, chuyển giữa 2 ô, vượt phần chưa xếp bị chặn', async () => {
  assert.equal((await move({ isbn, toLocationCode: A, quantity: 11 })).status, 409);
  assert.equal((await move({ isbn, toLocationCode: A, quantity: 6 })).status, 201);
  assert.equal((await move({ isbn, toLocationCode: B, quantity: 5 })).status, 409, 'chỉ còn 4 chưa xếp');
  assert.equal((await move({ isbn, fromLocationCode: A, toLocationCode: B, quantity: 2 })).status, 201);
  assert.equal((await move({ isbn, fromLocationCode: A, toLocationCode: B, quantity: 99 })).status, 409);
  assert.equal((await move({ isbn, fromLocationCode: A, toLocationCode: A, quantity: 1 })).status, 422);
  assert.equal((await move({ isbn, quantity: 1 })).status, 422);
  const inv = await api('GET', `/api/inventory/${ed}`, staff());
  assert.equal(inv.data.placed, 6);
  assert.equal(inv.data.unassigned, 4);
  assert.deepEqual(inv.data.locations.map((l) => [l.code, l.qty]).sort(), [
    [A, 4],
    [B, 2],
  ]);
  assert.equal(await onHand(ed), 10);
});

test('xuất kho chọn vị trí: trừ đúng ô; ô không đủ hàng bị chặn', async () => {
  const issue = (lines) => api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'DISPOSAL', reasonCode: 'DAMAGED', note: 'Hỏng nước', lines } });
  const bad = await issue([{ isbn, quantity: 3, locationCode: B }]);
  assert.equal(bad.status, 409);
  assert.equal(bad.data.error.code, 'INSUFFICIENT_LOCATION_STOCK');
  assert.equal(await onHand(ed), 10);
  const ok = await issue([{ isbn, quantity: 1, locationCode: B }]);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(await onHand(ed), 9);
  assert.equal(await placed(ed, B), 1);
  const detail = await api('GET', `/api/stock-issues/${ok.data.issueId}`, staff());
  assert.equal(detail.data.details[0].locationCode, B);
});

test('trừ tồn không chọn vị trí (bán hàng...): trigger trừ phần chưa xếp trước, rồi ô ít hàng nhất', async () => {
  const total = async () => Number((await query('SELECT COALESCE(SUM(qty),0) AS q FROM LocationStock WHERE editionId = ?', [ed]))[0].q);
  assert.equal(await total(), 5);
  await query('UPDATE Inventory SET qtyOnHand = qtyOnHand - 3 WHERE editionId = ?', [ed]);
  assert.equal(await total(), 5, 'còn trong phần chưa xếp');
  await query('UPDATE Inventory SET qtyOnHand = qtyOnHand - 2 WHERE editionId = ?', [ed]);
  assert.equal(await onHand(ed), 4);
  assert.equal(await total(), 4);
  assert.equal(await placed(ed, B), 0);
  assert.equal(await placed(ed, A), 4);
  assert.equal((await query('SELECT COUNT(*) AS n FROM LocationStock WHERE qty <= 0'))[0].n, 0);
  await query('UPDATE Inventory SET qtyOnHand = 4 + 6 WHERE editionId = ?', [ed]);
  assert.equal(await total(), 4);
});

test('nhập thẳng (confirm khi tạo) vào ô; kiểm kê chọn ô cộng/trừ đúng ô', async () => {
  const before = await onHand(ed);
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: new Date().toISOString().slice(0, 10), confirm: true, locationCode: B, lines: [{ isbn, quantity: 5, unitCost: 40000 }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'CONFIRMED');
  assert.equal(await onHand(ed), before + 5);
  assert.equal(await placed(ed, B), 5);
  const t = await api('POST', '/api/inventory/adjustments', {
    ...staff(),
    body: { reason: 'Kiểm kê ô A', lines: [{ isbn, actualQty: before + 5 - 2, locationCode: A }] },
  });
  assert.equal(t.status, 201, JSON.stringify(t.data));
  assert.equal(await placed(ed, A), 2);
  const up = await api('POST', '/api/inventory/adjustments', {
    ...staff(),
    body: { reason: 'Kiểm kê thừa', lines: [{ isbn, actualQty: before + 5, locationCode: A }] },
  });
  assert.equal(up.status, 201);
  assert.equal(await placed(ed, A), 4);
});

test('bộ lọc: vị trí theo khu/còn hàng, hàng theo vị trí, tồn kho theo ô; ngừng vị trí còn hàng bị chặn', async () => {
  const zone = encodeURIComponent(`Khu ${rnd}`);
  const l = await api('GET', `/api/locations?zone=${zone}&hasStock=true`, staff());
  assert.equal(l.data.total, 2);
  assert.ok(l.data.items.every((x) => x.totalQty > 0 && x.skuCount === 1));
  const s = await api('GET', `/api/locations/stock?isbn=${isbn}`, staff());
  assert.equal(s.data.total, 2);
  const inv = await api('GET', `/api/inventory?q=${A}`, staff());
  assert.ok(inv.data.items.some((x) => x.editionId === ed));
  const un = await api('GET', `/api/inventory?filter=unassigned&q=${isbn}`, staff());
  assert.ok(un.data.items.some((x) => x.editionId === ed && x.qtyPlaced < x.qtyOnHand));
  const locA = l.data.items.find((x) => x.code === A);
  assert.equal((await api('PATCH', `/api/locations/${locA.locationId}`, { ...staff(), body: { status: 'INACTIVE' } })).status, 409);
  await move({ isbn, fromLocationCode: A, quantity: 4 });
  assert.equal((await api('PATCH', `/api/locations/${locA.locationId}`, { ...staff(), body: { status: 'INACTIVE' } })).status, 200);
  assert.equal((await move({ isbn, toLocationCode: A, quantity: 1 })).status, 422, 'vị trí đã ngừng');
  const mv = await api('GET', `/api/locations/moves?editionId=${ed}`, staff());
  assert.ok(mv.data.total >= 5);
});
