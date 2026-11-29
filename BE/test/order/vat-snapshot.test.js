import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, mkEdition, newStaff, placeOrder, query } from '../helpers.js';

before(setup);
after(teardown);

test('đơn online và hóa đơn quầy chụp thuế suất lúc bán; đổi thuế sau không làm lệch dòng cũ', async () => {
  const ed = await mkEdition('Sách thuế', 90000, 20);
  await query('UPDATE Edition SET vatRate = 5 WHERE editionId = ?', [ed]);
  const { order } = await placeOrder('COD', { editionId: ed });
  const s = await newStaff('vat');
  await api('POST', '/api/staff/pos/shifts/open', { token: s.token, body: { openingCash: 0 } });
  const sale = await api('POST', '/api/staff/pos/sales', { token: s.token, body: { paymentMethod: 'CASH', lines: [{ editionId: ed, quantity: 1 }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  await query('UPDATE Edition SET vatRate = 8 WHERE editionId = ?', [ed]);
  const [oi] = await query('SELECT vatRate FROM OrderItem WHERE orderId = ? AND editionId = ?', [order.orderId, ed]);
  const [pi] = await query('SELECT vatRate FROM PosSaleItem WHERE saleId = ? AND editionId = ?', [sale.data.saleId, ed]);
  assert.equal(Number(oi.vatRate), 5);
  assert.equal(Number(pi.vatRate), 5);
});
