import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spreadReserved } from '../../src/modules/inventory/reservation.js';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const A = `RA-${rnd}`,
  B = `RB-${rnd}`;
let ed, sku;

const spread = (onHandQty, reserved, stock) => {
  const r = spreadReserved({ onHand: onHandQty, reserved, stock });
  return { ...r, byLocation: Object.fromEntries(r.byLocation) };
};

test('spreadReserved: giữ phần chưa xếp trước, phần dư dồn vào ô ít hàng nhất', () => {
  const stock = [
    { locationId: 'a', qty: 4 },
    { locationId: 'b', qty: 2 },
  ];
  assert.deepEqual(spread(10, 0, stock), { unassigned: 4, unassignedReserved: 0, unassignedAvailable: 4, byLocation: { a: 0, b: 0 } });
  assert.deepEqual(spread(10, 3, stock), { unassigned: 4, unassignedReserved: 3, unassignedAvailable: 1, byLocation: { a: 0, b: 0 } });
  assert.deepEqual(spread(10, 5, stock), { unassigned: 4, unassignedReserved: 4, unassignedAvailable: 0, byLocation: { a: 0, b: 1 } });
  assert.deepEqual(spread(10, 10, stock), { unassigned: 4, unassignedReserved: 4, unassignedAvailable: 0, byLocation: { a: 4, b: 2 } });
});

test('spreadReserved: đã xếp hết thì giữ dồn từ ô ít hàng; bằng nhau thì theo mã vị trí; không có ô nào', () => {
  assert.deepEqual(
    spread(6, 3, [
      { locationId: 'a', qty: 4 },
      { locationId: 'b', qty: 2 },
    ]).byLocation,
    { a: 1, b: 2 },
  );
  assert.deepEqual(
    spread(6, 2, [
      { locationId: 'b', qty: 3 },
      { locationId: 'a', qty: 3 },
    ]).byLocation,
    { a: 2, b: 0 },
  );
  const none = spread(5, 2, []);
  assert.deepEqual([none.unassigned, none.unassignedReserved, none.unassignedAvailable], [5, 2, 3]);
  const total = (s, r) => Object.values(spread(s.reduce((x, y) => x + y.qty, 0) + 3, r, s).byLocation).reduce((x, y) => x + y, 0);
  assert.equal(
    total(
      [
        { locationId: 'a', qty: 4 },
        { locationId: 'b', qty: 2 },
      ],
      7,
    ),
    4,
  );
});

before(async () => {
  await setup();
  ed = await mkEdition('Sách giữ vị trí', 100000, 10);
  [{ sku }] = await query('SELECT sku FROM Edition WHERE editionId = ?', [ed]);
  for (const code of [A, B]) {
    const r = await api('POST', '/api/locations', { ...staff(), body: { code, zone: `Khu R ${rnd}` } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  for (const [code, quantity] of [
    [A, 4],
    [B, 2],
  ])
    assert.equal((await api('POST', '/api/locations/transfers', { ...staff(), body: { sku, toLocationCode: code, quantity } })).status, 201);
  await query('UPDATE Inventory SET qtyReserved = 5 WHERE editionId = ?', [ed]);
});
after(teardown);

test('GET /inventory/:id: giữ hàng chia theo vị trí, phần chưa xếp bị giữ trước', async () => {
  const r = await api('GET', `/api/inventory/${ed}`, staff());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.qtyReserved, 5);
  assert.equal(r.data.qtyAvailable, 5);
  assert.deepEqual([r.data.unassigned, r.data.unassignedReserved, r.data.unassignedAvailable], [4, 4, 0]);
  const by = Object.fromEntries(r.data.locations.map((l) => [l.code, l]));
  assert.deepEqual([by[A].qty, by[A].qtyReserved, by[A].qtyAvailable], [4, 0, 4]);
  assert.deepEqual([by[B].qty, by[B].qtyReserved, by[B].qtyAvailable], [2, 1, 1]);
  const sum = r.data.unassignedReserved + r.data.locations.reduce((s, l) => s + l.qtyReserved, 0);
  assert.equal(sum, r.data.qtyReserved);
});

test('GET /locations/stock: mỗi dòng có qtyReserved và qtyAvailable theo vị trí', async () => {
  const r = await api('GET', `/api/locations/stock?sku=${sku}`, staff());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const by = Object.fromEntries(r.data.items.map((x) => [x.locationCode, x]));
  assert.deepEqual([by[A].qtyReserved, by[A].qtyAvailable], [0, 4]);
  assert.deepEqual([by[B].qtyReserved, by[B].qtyAvailable], [1, 1]);
  assert.equal(by[A].sku, sku);
});

test('xuất kho từ ô có hàng đang giữ: vượt phần khả dụng của ô bị chặn LOCATION_STOCK_RESERVED, không trừ gì', async () => {
  const issue = (lines, confirm = true) =>
    api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'DISPOSAL', reasonCode: 'DAMAGED', note: 'Hỏng nước', confirm, lines } });
  const bad = await issue([{ sku, quantity: 2, locationCode: B }]);
  assert.equal(bad.status, 409, JSON.stringify(bad.data));
  assert.equal(bad.data.error.code, 'LOCATION_STOCK_RESERVED');
  assert.deepEqual(
    [
      bad.data.error.details.location,
      bad.data.error.details.qty,
      bad.data.error.details.reserved,
      bad.data.error.details.available,
      bad.data.error.details.requested,
    ],
    [B, 2, 1, 1, 2],
  );
  assert.equal(await onHand(ed), 10);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM StockMovement WHERE editionId = ? AND movementType = ?', [ed, 'ISSUE']);
  assert.equal(n, 0);

  const draft = await issue([{ sku, quantity: 2, locationCode: B }], false);
  assert.equal(draft.status, 201, 'nháp không trừ tồn nên không bị chặn');
  const confirm = await api('POST', `/api/stock-issues/${draft.data.issueId}/confirm`, staff());
  assert.equal(confirm.status, 409);
  assert.equal(confirm.data.error.code, 'LOCATION_STOCK_RESERVED');
  assert.equal(await onHand(ed), 10);

  const ok = await issue([{ sku, quantity: 1, locationCode: B }]);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(await onHand(ed), 9);
});

test('xuất kho không chọn vị trí chỉ bị chặn theo tồn khả dụng toàn ấn bản', async () => {
  const issue = (quantity) =>
    api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'DISPOSAL', reasonCode: 'DAMAGED', note: 'Hỏng nước', lines: [{ sku, quantity }] } });
  const over = await issue(5);
  assert.equal(over.status, 409);
  assert.equal(over.data.error.code, 'INSUFFICIENT_STOCK');
  assert.equal(over.data.error.details.available, 4);
  assert.equal((await issue(4)).status, 201);
  assert.equal(await onHand(ed), 5);
});

test('sau khi hàng được xuất, phần giữ được chia lại và ô còn hàng khả dụng đúng', async () => {
  const r = await api('GET', `/api/inventory/${ed}`, staff());
  assert.equal(r.data.qtyOnHand, 5);
  assert.equal(r.data.qtyAvailable, 0);
  const held = r.data.unassignedReserved + r.data.locations.reduce((s, l) => s + l.qtyReserved, 0);
  assert.equal(held, 5);
  assert.ok(r.data.locations.every((l) => l.qtyAvailable === l.qty - l.qtyReserved && l.qtyAvailable >= 0));
  const f = await api('GET', `/api/inventory?filter=reserved&q=${sku}`, staff());
  assert.ok(f.data.items.some((x) => x.editionId === ed));
});
