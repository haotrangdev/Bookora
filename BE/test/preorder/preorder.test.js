import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { notifyPreorders } from '../../src/modules/preorder/index.js';

const DEFAULTS = { PREORDER_ENABLED: '1', PREORDER_MAX_QTY: '20', PREORDER_MAX_ACTIVE: '10', PREORDER_PRIORITY_HOURS: '48' };
const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
const resetParams = async () => {
  for (const [k, v] of Object.entries(DEFAULTS)) await setParam(k, v);
};
const reg = (c, editionId, quantity = 1) => api('POST', '/api/preorders', { token: c.token, body: { editionId, quantity } });
const wait = () => new Promise((r) => setTimeout(r, 1100));
const row = async (id) => (await query('SELECT * FROM Preorder WHERE preorderId = ?', [id]))[0];
const mails = async (id) => (await query(`SELECT COUNT(*) AS n FROM EmailOutbox WHERE dedupeKey LIKE ?`, [`preorder:${id}:%`]))[0].n;
const setStock = (ed, n) => query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [n, ed]);

before(async () => {
  await setup();
  await resetParams();
  await query("UPDATE Preorder SET status = 'CANCELLED' WHERE status IN ('WAITING','NOTIFIED')");
});
after(async () => {
  await resetParams();
  await teardown();
});

test('đăng ký: chỉ sách giấy đang bán và hết hàng; xếp hàng theo thứ tự; đăng ký lại chỉ đổi số lượng; hủy', async () => {
  const ed = await mkEdition('Sách sắp về', 100000, 0);
  const inStock = await mkEdition('Sách còn hàng', 100000, 5);
  const [a, b] = [await newCustomer('pre'), await newCustomer('pre')];

  assert.equal((await api('POST', '/api/preorders', { body: { editionId: ed } })).status, 401);
  const stocked = await reg(a, inStock);
  assert.equal(stocked.status, 409);
  assert.equal(stocked.data.error.code, 'IN_STOCK');
  assert.equal((await reg(a, ed, 21)).data.error.code, 'PREORDER_QTY_EXCEEDED');
  assert.equal((await reg(a, uuid())).status, 404);

  const r1 = await reg(a, ed, 2);
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  assert.equal(r1.data.position, 1);
  await wait();
  const r2 = await reg(b, ed);
  assert.equal(r2.data.position, 2);
  const again = await reg(a, ed, 3);
  assert.equal(again.data.preorderId, r1.data.preorderId);
  assert.equal((await row(r1.data.preorderId)).quantity, 3);

  const mine = await api('GET', '/api/preorders', { token: a.token });
  assert.equal(mine.data.total, 1);
  assert.deepEqual([mine.data.items[0].status, mine.data.items[0].position], ['WAITING', 1]);

  assert.equal((await api('DELETE', `/api/preorders/${r2.data.preorderId}`, { token: a.token })).status, 404);
  assert.equal((await api('DELETE', `/api/preorders/${r2.data.preorderId}`, { token: b.token })).status, 200);
  assert.equal((await api('DELETE', `/api/preorders/${r2.data.preorderId}`, { token: b.token })).data.error.code, 'PREORDER_NOT_ACTIVE');
  await wait();
  const back = await reg(b, ed, 1);
  assert.equal(back.data.position, 2);
});

test('giới hạn số đăng ký đang hoạt động và công tắc PREORDER_ENABLED', async () => {
  const [e1, e2] = [await mkEdition('Sách giới hạn 1', 100000, 0), await mkEdition('Sách giới hạn 2', 100000, 0)];
  const c = await newCustomer('prelim');
  await setParam('PREORDER_MAX_ACTIVE', '1');
  assert.equal((await reg(c, e1)).status, 201);
  assert.equal((await reg(c, e1, 2)).status, 201);
  const over = await reg(c, e2);
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'PREORDER_LIMIT');
  await setParam('PREORDER_MAX_ACTIVE', '10');
  await setParam('PREORDER_ENABLED', '0');
  assert.equal((await reg(c, e2)).data.error.code, 'PREORDER_DISABLED');
  await setParam('PREORDER_ENABLED', '1');
  assert.equal((await reg(c, e2)).status, 201);
});

test('job: báo theo thứ tự đăng ký đến khi hết hàng, dừng ở người không đủ số lượng, hết hạn thì nhường, không báo trùng', async () => {
  const ed = await mkEdition('Sách FIFO', 100000, 0);
  const [c1, c2, c3] = [await newCustomer('f'), await newCustomer('f'), await newCustomer('f')];
  const p1 = (await reg(c1, ed, 2)).data.preorderId;
  await wait();
  const p2 = (await reg(c2, ed, 2)).data.preorderId;
  await wait();
  const p3 = (await reg(c3, ed, 2)).data.preorderId;

  await setStock(ed, 0);
  assert.deepEqual(await notifyPreorders(), { sent: 0 });

  await setStock(ed, 3);
  await notifyPreorders();
  assert.equal((await row(p1)).status, 'NOTIFIED');
  assert.ok((await row(p1)).expiresAt);
  assert.equal((await row(p2)).status, 'WAITING');
  assert.equal((await row(p3)).status, 'WAITING');
  assert.equal(await mails(p1), 1);
  await notifyPreorders();
  assert.equal(await mails(p1), 1);
  assert.equal((await row(p2)).status, 'WAITING');

  await query(`UPDATE Preorder SET expiresAt = NOW() - INTERVAL 1 HOUR WHERE preorderId = ?`, [p1]);
  await notifyPreorders();
  assert.equal((await row(p1)).status, 'EXPIRED');
  assert.equal((await row(p2)).status, 'NOTIFIED');
  assert.equal((await row(p3)).status, 'WAITING');
  assert.equal(await mails(p2), 1);

  await setStock(ed, 6);
  await notifyPreorders();
  assert.equal((await row(p3)).status, 'NOTIFIED');
  assert.equal(await mails(p3), 1);
});

test('job: khách đặt mua sau khi được báo thì đăng ký chuyển FULFILLED và nhả phần giữ ưu tiên', async () => {
  const ed = await mkEdition('Sách đã đặt', 100000, 0);
  const [c1, c2] = [await newCustomer('ful'), await newCustomer('ful')];
  const p1 = (await reg(c1, ed, 1)).data.preorderId;
  await wait();
  const p2 = (await reg(c2, ed, 1)).data.preorderId;
  await setStock(ed, 1);
  await notifyPreorders();
  assert.equal((await row(p1)).status, 'NOTIFIED');
  assert.equal((await row(p2)).status, 'WAITING');

  await api('POST', '/api/cart/items', { token: c1.token, body: { editionId: ed, quantity: 1 } });
  const q = await api('POST', '/api/checkout/quote', { token: c1.token, body: { addressId: c1.addressId } });
  const o = await api('POST', '/api/orders', {
    token: c1.token,
    headers: { 'idempotency-key': `pre-${uuid()}` },
    body: { addressId: c1.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  await notifyPreorders();
  assert.equal((await row(p1)).status, 'FULFILLED');
  assert.equal((await row(p2)).status, 'WAITING');
});

test('tắt PREORDER_ENABLED: job không đổi gì; options báo preorder và ngày dự kiến', async () => {
  const ed = await mkEdition('Sách ngày dự kiến', 100000, 0);
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [ed]);
  const set = await api('PATCH', `/api/admin/editions/${ed}/details`, { token: ctx.adminToken, body: { expectedAt: '2026-12-01' } });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  let o = (await api('GET', `/api/books/${workId}/options`)).data.find((x) => x.editionId === ed);
  assert.deepEqual([o.buy.preorder, o.buy.expectedAt], [true, '2026-12-01']);

  const c = await newCustomer('off');
  const p = (await reg(c, ed)).data.preorderId;
  await setStock(ed, 2);
  await setParam('PREORDER_ENABLED', '0');
  assert.deepEqual(await notifyPreorders(), { sent: 0 });
  assert.equal((await row(p)).status, 'WAITING');
  o = (await api('GET', `/api/books/${workId}/options`)).data.find((x) => x.editionId === ed);
  assert.equal(o.buy.preorder, false);
  await setParam('PREORDER_ENABLED', '1');
  assert.equal((await api('PATCH', `/api/admin/editions/${ed}/details`, { token: ctx.adminToken, body: { expectedAt: 'abc' } })).status, 400);
});
