import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition } from '../helpers.js';

before(setup);
after(teardown);

const admin = () => ({ token: ctx.adminToken });
const staff = () => ({ token: ctx.staffToken });
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const summary = async () => (await api('GET', `/api/admin/reports/revenue-summary?from=${today()}&to=${today()}&groupBy=month`, admin())).data;

test('bán tại quầy tính vào POS, hóa đơn hủy thì không tính; chỉ admin xem', async () => {
  const before = await summary();
  const editionId = await mkEdition(`Sách quầy ${Math.random()}`, 70000, 10);
  const sale = (qty) => api('POST', '/api/staff/pos/sales', { ...staff(), body: { paymentMethod: 'CASH', lines: [{ editionId, quantity: qty }] } });
  const a = await sale(2);
  const b = await sale(1);
  await api('POST', `/api/staff/pos/sales/${b.data.saleId}/void`, { ...staff(), body: { reason: 'Nhập sai' } });
  const now = await summary();
  assert.equal(now.totals.pos - before.totals.pos, Number(a.data.totalAmount));
  assert.ok(now.rows.every((x) => /^\d{4}-\d{2}$/.test(x.period)));
  assert.equal((await api('GET', `/api/admin/reports/revenue-summary?from=${today()}&to=${today()}`, staff())).status, 403);
});
