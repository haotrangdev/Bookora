import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, newCustomer, mkEdition, inv } from '../helpers.js';
import { uuid } from '../../src/utils/security.js';

before(setup);
after(teardown);

const staff = () => ({ token: ctx.staffToken });
const count = (rs, status) => rs.filter((r) => r.status === status).length;

test('POS và đơn online tranh bản cuối => chỉ một bên được, tồn không âm', async () => {
  const editionId = await mkEdition(`Bản cuối ${Math.random()}`, 80000, 1);
  const c = await newCustomer('pos');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity: 1 } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  const online = () =>
    api('POST', '/api/orders', {
      token: c.token,
      headers: { 'idempotency-key': `k-${uuid()}` },
      body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
    });
  const pos = () => api('POST', '/api/staff/pos/sales', { ...staff(), body: { paymentMethod: 'CASH', lines: [{ editionId, quantity: 1 }] } });
  const rs = await Promise.all([online(), pos(), pos()]);
  assert.equal(count(rs, 201), 1, JSON.stringify(rs.map((r) => [r.status, r.data?.error?.code])));
  const i = await inv(editionId);
  assert.ok(i.qtyOnHand >= 0 && i.qtyReserved >= 0 && i.qtyOnHand - i.qtyReserved >= 0, JSON.stringify(i));
});

test('hủy hóa đơn POS đồng thời => cộng kho lại đúng một lần', async () => {
  const editionId = await mkEdition(`Hủy quầy ${Math.random()}`, 80000, 10);
  const sale = await api('POST', '/api/staff/pos/sales', { ...staff(), body: { paymentMethod: 'CASH', lines: [{ editionId, quantity: 3 }] } });
  assert.equal((await inv(editionId)).qtyOnHand, 7);
  const rs = await Promise.all(
    Array.from({ length: 4 }, () => api('POST', `/api/staff/pos/sales/${sale.data.saleId}/void`, { ...staff(), body: { reason: 'Nhập sai' } })),
  );
  assert.equal(count(rs, 200), 1, JSON.stringify(rs.map((r) => r.status).sort()));
  assert.equal((await inv(editionId)).qtyOnHand, 10);
});
