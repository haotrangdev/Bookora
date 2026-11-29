import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, newStaff, query, rnd, uuid } from '../helpers.js';

let manager;
before(async () => {
  await setup();
  manager = await newStaff('qm');
  const r = await api('PUT', `/api/admin/staff/${manager.staffId}/permissions`, { token: ctx.adminToken, body: { jobRole: 'MANAGER' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
after(teardown);

const S = (method, path, body) => api(method, `/api/staff/quotations${path}`, { token: manager.token, body });

test('quote.manage chỉ cấp cho MANAGER: nhân viên thường 403, chưa đăng nhập 401', async () => {
  assert.equal((await api('GET', '/api/staff/quotations', { token: ctx.staffToken })).status, 403);
  assert.equal((await api('POST', '/api/staff/quotations', { token: ctx.staffToken, body: { buyerName: 'A', lines: [] } })).status, 403);
  assert.equal((await api('GET', '/api/staff/quotations')).status, 401);
  assert.equal((await S('GET', '')).status, 200);
});

test('báo giá dùng giá nhóm khách, chặn giá dưới vốn, gửi email, ghi nhận phản hồi, xuất Excel', async () => {
  const code = `Q${uuid().slice(0, 6).replace(/-/g, '')}`.toUpperCase();
  await api('POST', '/api/admin/customer-groups', { token: ctx.adminToken, body: { groupCode: code, name: 'Thư viện', discountPercent: 20 } });
  const c = await newCustomer('quo');
  await api('PUT', `/api/admin/customer-groups/customers/${c.customerId}`, { token: ctx.adminToken, body: { groupCode: code } });
  const e1 = await mkEdition('Báo giá A', 100000, 50);
  const e2 = await mkEdition('Báo giá B', 50000, 50);

  const r = await S('POST', '', {
    customerId: c.customerId,
    lines: [
      { editionId: e1, quantity: 10 },
      { editionId: e2, quantity: 4, unitPrice: 45000 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const byId = Object.fromEntries(r.data.lines.map((l) => [l.editionId, l]));
  assert.equal(byId[e1].unitPrice, 80000);
  assert.equal(byId[e2].unitPrice, 45000);
  assert.equal(r.data.subtotal, 80000 * 10 + 45000 * 4);
  assert.equal(r.data.status, 'DRAFT');

  await query('UPDATE Edition SET costPrice = 60000 WHERE editionId = ?', [e1]);
  const low = await S('POST', '', { buyerName: 'Trường A', lines: [{ editionId: e1, quantity: 1, unitPrice: 50000 }] });
  assert.equal(low.status, 422);
  assert.equal(low.data.error.code, 'BELOW_COST');

  const id = r.data.quotationId;
  assert.equal((await S('POST', `/${id}/decision`, { accept: true })).status, 409);
  assert.equal((await S('POST', `/${id}/send`)).data.status, 'SENT');
  assert.equal((await S('POST', `/${id}/send`)).status, 409);
  assert.equal((await query('SELECT COUNT(*) AS n FROM EmailOutbox WHERE dedupeKey = ?', [`quote-sent:${id}`]))[0].n, 1);

  const xl = await api('GET', `/api/staff/quotations/${id}/export.xlsx`, { token: manager.token });
  assert.equal(xl.status, 200);

  assert.equal((await S('POST', `/${id}/decision`, { accept: true })).data.status, 'ACCEPTED');
  assert.equal((await S('POST', `/${id}/cancel`)).status, 409);
  assert.ok((await S('GET', '?status=ACCEPTED')).data.items.some((x) => x.quotationId === id));
});

test('báo giá quá hạn không chấp nhận được; hủy được khi còn nháp; thiếu người mua bị từ chối', async () => {
  const e = await mkEdition('Báo giá C', 70000, 10);
  assert.equal((await S('POST', '', { lines: [{ editionId: e, quantity: 1 }] })).status, 400);
  const q = await S('POST', '', { buyerName: `Đại lý ${rnd}`, buyerEmail: `dl${rnd}@example.com`, lines: [{ editionId: e, quantity: 2 }] });
  const id = q.data.quotationId;
  await S('POST', `/${id}/send`);
  await query('UPDATE Quotation SET validUntil = CURDATE() - INTERVAL 2 DAY WHERE quotationId = ?', [id]);
  assert.equal((await S('GET', `/${id}`)).data.expired, true);
  assert.equal((await S('POST', `/${id}/decision`, { accept: true })).status, 409);
  assert.equal((await S('POST', `/${id}/decision`, { accept: false })).data.status, 'REJECTED');

  const d = await S('POST', '', { buyerName: 'Nháp', lines: [{ editionId: e, quantity: 1 }] });
  assert.equal((await S('POST', `/${d.data.quotationId}/cancel`)).data.status, 'CANCELLED');
});

test('lập hóa đơn quầy từ báo giá đã chấp nhận: giữ giá chốt, một báo giá một hóa đơn, hủy hóa đơn thì lập lại được', async () => {
  const e = await mkEdition('Báo giá lập HĐ', 100000, 20);
  const q = await S('POST', '', { buyerName: 'Đại lý X', buyerEmail: `x${rnd}@example.com`, lines: [{ editionId: e, quantity: 3, unitPrice: 70000 }] });
  const id = q.data.quotationId;
  const pos = (body) => api('POST', '/api/staff/pos/sales', { token: ctx.staffToken, body: { paymentMethod: 'CASH', ...body } });

  const early = await pos({ quotationId: id });
  assert.equal(early.status, 409);
  assert.equal(early.data.error.code, 'QUOTE_NOT_ACCEPTED');

  await S('POST', `/${id}/send`);
  await S('POST', `/${id}/decision`, { accept: true });
  const mixed = await pos({ quotationId: id, lines: [{ editionId: e, quantity: 1 }] });
  assert.equal(mixed.status, 400);

  const s = await pos({ quotationId: id });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  assert.equal(Number(s.data.totalAmount), 210000);
  assert.equal((await S('GET', `/${id}`)).data.convertedSaleId, s.data.saleId);
  assert.equal((await pos({ quotationId: id })).data.error.code, 'QUOTE_ALREADY_CONVERTED');

  const v = await api('POST', `/api/staff/pos/sales/${s.data.saleId}/void`, { token: ctx.staffToken, body: { reason: 'Khách đổi ý' } });
  assert.equal(v.status, 200);
  assert.equal((await S('GET', `/${id}`)).data.convertedSaleId, null);
  assert.equal((await pos({ quotationId: id })).status, 201);
});
