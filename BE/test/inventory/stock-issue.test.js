import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const issue = (body) =>
  api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'DISPOSAL', reasonCode: 'DAMAGED', note: 'Ướt do dột mái', ...body } });
let ed, isbn;

before(async () => {
  await setup();
  ed = await mkEdition('Sách xuất kho', 100000, 20);
  [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
  await query('UPDATE Edition SET costPrice = 40000 WHERE editionId = ?', [ed]);
});
after(teardown);

test('xuất huỷ theo ISBN: trừ tồn, ghi nhật ký, chốt giá vốn', async () => {
  const r = await issue({ lines: [{ isbn, quantity: 3 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'CONFIRMED');
  assert.equal(r.data.totalQuantity, 3);
  assert.equal(r.data.totalCost, 120_000);
  assert.equal(await onHand(ed), 17);
  const [m] = await query(`SELECT * FROM StockMovement WHERE referenceType = 'STOCK_ISSUE' AND referenceId = ?`, [r.data.issueId]);
  assert.equal(m.movementType, 'ISSUE');
  assert.equal(m.quantity, -3);
  assert.equal(m.qtyAfter, 17);
});

test('nháp không trừ tồn, xác nhận mới trừ, không xác nhận hai lần', async () => {
  const r = await issue({
    issueType: 'GIFT',
    reasonCode: undefined,
    note: undefined,
    recipient: `Đối tác ${rnd}`,
    confirm: false,
    lines: [{ editionId: ed, quantity: 2 }],
  });
  assert.equal(r.data.status, 'DRAFT');
  assert.equal(r.data.reasonCode, 'GIFT');
  assert.equal(await onHand(ed), 17);
  const c = await api('POST', `/api/stock-issues/${r.data.issueId}/confirm`, { ...staff(), body: {} });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(await onHand(ed), 15);
  assert.equal((await api('POST', `/api/stock-issues/${r.data.issueId}/confirm`, { ...staff(), body: {} })).status, 409);
});

test('huỷ nháp; lý do sai loại, thiếu ghi chú xuất huỷ, vượt tồn khả dụng đều bị chặn', async () => {
  const d = await issue({ issueType: 'PROMO', reasonCode: undefined, note: undefined, confirm: false, lines: [{ editionId: ed, quantity: 1 }] });
  const x = await api('POST', `/api/stock-issues/${d.data.issueId}/cancel`, { ...staff(), body: {} });
  assert.equal(x.data.status, 'CANCELLED');
  assert.equal((await api('POST', `/api/stock-issues/${d.data.issueId}/confirm`, { ...staff(), body: {} })).status, 409);
  assert.equal((await issue({ issueType: 'GIFT', reasonCode: 'LOST', lines: [{ editionId: ed, quantity: 1 }] })).status, 422);
  assert.equal((await issue({ note: undefined, lines: [{ editionId: ed, quantity: 1 }] })).status, 422);
  const big = await issue({ lines: [{ editionId: ed, quantity: 999 }] });
  assert.equal(big.status, 409);
  assert.equal(big.data.error.code, 'INSUFFICIENT_STOCK');
  assert.equal(await onHand(ed), 15);
});

test('danh sách lọc theo loại, lý do, ISBN, từ khóa; báo cáo gộp theo lý do', async () => {
  const byIsbn = await api('GET', `/api/stock-issues?isbn=${isbn}&status=CONFIRMED`, staff());
  assert.equal(byIsbn.data.items.length, 2);
  const byReason = await api('GET', '/api/stock-issues?reasonCode=DAMAGED', staff());
  assert.ok(byReason.data.items.every((i) => i.reasonCode === 'DAMAGED'));
  const byQ = await api('GET', `/api/stock-issues?q=${encodeURIComponent(`Đối tác ${rnd}`)}`, staff());
  assert.equal(byQ.data.items.length, 1);
  const rep = await api('GET', '/api/stock-issues/report', staff());
  const dmg = rep.data.items.find((i) => i.reasonCode === 'DAMAGED');
  assert.ok(dmg.quantity >= 3 && dmg.cost >= 120_000);
  assert.ok(rep.data.items.some((i) => i.reasonCode === 'GIFT'));
  const det = await api('GET', `/api/stock-issues/${byIsbn.data.items[0].issueId}`, staff());
  assert.equal(det.data.details[0].isbn, isbn);
});
