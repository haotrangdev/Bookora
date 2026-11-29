import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, newCustomer, placeOrder, orderRow, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const del = (c, password = 'Matkhau123') => api('DELETE', '/api/auth/me', { token: c.token, body: { password } });

test('xuất dữ liệu: có hồ sơ, địa chỉ, đơn kèm dòng hàng; cần đăng nhập', async () => {
  const c = await newCustomer('exp');
  const o = await placeOrder('COD');
  assert.equal((await api('POST', '/api/auth/me/export')).status, 401);
  const r = await api('POST', '/api/auth/me/export', { token: c.token, body: { password: 'Matkhau123' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.account.email, c.email);
  assert.equal(r.data.addresses.length, 1);
  assert.equal(r.data.orders.length, 0);
  assert.ok(o);
});

test('xóa tài khoản: sai mật khẩu bị từ chối; còn đơn đang mở bị chặn 422', async () => {
  const c = await newCustomer('delb');
  assert.equal((await del(c, 'sai')).status, 400);
  const quote = await api('POST', '/api/cart/items', { token: c.token, body: { editionId: (await import('../helpers.js')).ctx.edition, quantity: 1 } });
  assert.equal(quote.status, 201);
  await query(
    `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, paymentStatus, subtotal, totalAmount, paymentMethod, shippingAddressSnapshot) VALUES (UUID(), ?, ?, 'CONFIRMED', 'UNPAID', 1000, 1000, 'COD', '{}')`,
    [`DH${uuid().slice(0, 8).toUpperCase()}`, c.customerId],
  );
  const r = await del(c);
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'ACCOUNT_HAS_OPEN_ITEMS');
  assert.equal(r.data.error.details.openOrders, 1);
  assert.equal((await api('GET', '/api/auth/me', { token: c.token })).status, 200);
});

test('xóa tài khoản: ẩn danh thông tin, giữ đơn, hủy phiên, không đăng nhập lại được', async () => {
  const c = await newCustomer('del');
  await query(`UPDATE Customer SET phone = '0901112233', dateOfBirth = '1990-01-01' WHERE customerId = ?`, [c.customerId]);
  const orderId = (await query(`SELECT UUID() AS id`))[0].id;
  await query(
    `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, paymentStatus, subtotal, totalAmount, paymentMethod, shippingAddressSnapshot) VALUES (?, ?, ?, 'COMPLETED', 'PAID', 1000, 1000, 'COD', ?)`,
    [
      orderId,
      `DH${uuid().slice(0, 8).toUpperCase()}`,
      c.customerId,
      JSON.stringify({ receiverName: 'Nguyễn Văn A', phone: '0901234567', detail: '12 Lê Lợi' }),
    ],
  );
  const r = await del(c);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [acc] = await query('SELECT * FROM Account WHERE email LIKE ?', [`deleted-%`]);
  assert.ok(acc);
  const [cu] = await query('SELECT * FROM Customer WHERE customerId = ?', [c.customerId]);
  assert.equal(cu.fullName, 'Đã xóa');
  assert.equal(cu.phone, null);
  assert.equal(cu.dateOfBirth, null);
  const [addr] = await query('SELECT * FROM Address WHERE customerId = ?', [c.customerId]);
  assert.equal(addr.detail, '-');
  const o = await orderRow(orderId);
  assert.equal(o.totalAmount, 1000);
  assert.equal(JSON.parse(JSON.stringify(o.shippingAddressSnapshot)).phone, '');
  assert.equal((await api('GET', '/api/auth/me', { token: c.token })).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { body: { email: c.email, password: 'Matkhau123' } })).status, 401);
  const [{ a }] = await query(`SELECT COUNT(*) AS a FROM AuditLog WHERE action = 'ACCOUNT_ANONYMIZED' AND entityId = ?`, [acc.accountId]);
  assert.equal(a, 1);
});

test('xóa tài khoản: yêu cầu hỗ trợ đang mở chặn xóa; sau khi đóng thì phiếu hỗ trợ được ẩn danh', async () => {
  const c = await newCustomer('delx');
  const ticketId = (await query('SELECT UUID() AS id'))[0].id;
  await query(
    `INSERT INTO SupportTicket (ticketId, customerId, name, email, phone, category, message) VALUES (?, ?, 'Nguyễn Văn B', 'b@example.com', '0900000001', 'OTHER', 'Cần hỗ trợ')`,
    [ticketId, c.customerId],
  );
  const blocked = await del(c);
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.error.details.openTickets, 1);
  await query(`UPDATE SupportTicket SET status = 'CLOSED', closedAt = NOW() WHERE ticketId = ?`, [ticketId]);
  assert.equal((await del(c)).status, 200);
  const [t] = await query('SELECT name, email, phone FROM SupportTicket WHERE ticketId = ?', [ticketId]);
  assert.deepEqual([t.name, t.phone], ['Đã xóa', null]);
  assert.notEqual(t.email, 'b@example.com');
});
