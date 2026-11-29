import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, query, rnd, newCustomer } from '../helpers.js';
import { flagOverdueTickets } from '../../src/modules/support/index.js';

before(setup);
after(async () => {
  await query('UPDATE SiteInfo SET complaintResponseDays = 7');
  await teardown();
});

const create = (tag) =>
  api('POST', '/api/support', {
    body: { name: 'Khách SLA', email: `sla${tag}${rnd}@example.com`, category: 'OTHER', message: 'Tôi cần được hỗ trợ về đơn hàng của mình' },
  });
const staff = (method, path, body) => api(method, `/api/staff/support${path}`, { token: ctx.staffToken, body });
const days = async (id) => (await query('SELECT TIMESTAMPDIFF(HOUR, createdAt, dueAt) / 24 AS d FROM SupportTicket WHERE ticketId = ?', [id]))[0].d;

test('hạn phản hồi lấy theo complaintResponseDays của người bán và ghi trong email xác nhận', async () => {
  const a = await create('a');
  assert.equal(a.status, 201);
  assert.ok(a.data.dueAt);
  assert.equal(Math.round(await days(a.data.ticketId)), 7);

  await query('UPDATE SiteInfo SET complaintResponseDays = 2');
  const b = await create('b');
  assert.equal(Math.round(await days(b.data.ticketId)), 2);
  const [mail] = await query('SELECT body FROM EmailOutbox WHERE dedupeKey = ?', [`ticket-ack:${b.data.ticketId}`]);
  assert.match(mail.body, /trong vòng 2 ngày/);
  await query('UPDATE SiteInfo SET complaintResponseDays = 7');
});

test('quá hạn: lọc được, job báo ngoại lệ một lần, trả lời thì tự đóng ngoại lệ', async () => {
  const late = (await create('late')).data.ticketId;
  const fresh = (await create('fresh')).data.ticketId;
  await query('UPDATE SupportTicket SET dueAt = NOW() - INTERVAL 1 HOUR WHERE ticketId = ?', [late]);

  const list = (await staff('GET', '?overdue=1')).data.items.map((t) => t.ticketId);
  assert.ok(list.includes(late) && !list.includes(fresh));
  const all = (await staff('GET', '?status=OPEN')).data.items;
  assert.equal(all.find((t) => t.ticketId === late).overdue, 1);
  assert.equal(all.find((t) => t.ticketId === fresh).overdue, 0);

  await flagOverdueTickets();
  await flagOverdueTickets();
  const ex = () => query(`SELECT status, refType FROM ExceptionItem WHERE type = 'TICKET_OVERDUE' AND refId = ?`, [late]);
  assert.deepEqual(
    (await ex()).map((e) => [e.refType, e.status]),
    [['TICKET', 'OPEN']],
  );
  assert.equal((await query(`SELECT 1 FROM ExceptionItem WHERE type = 'TICKET_OVERDUE' AND refId = ?`, [fresh])).length, 0);

  assert.equal((await staff('POST', `/${late}/reply`, { reply: 'Xin lỗi vì phản hồi chậm, đã xử lý xong.' })).data.status, 'CLOSED');
  assert.equal((await ex())[0].status, 'AUTO_RESOLVED');
  assert.ok(!(await staff('GET', '?overdue=1')).data.items.some((t) => t.ticketId === late));
});

test('khách thấy hạn phản hồi trong danh sách yêu cầu của mình', async () => {
  const c = await newCustomer('slam');
  const t = await api('POST', '/api/support', {
    token: c.token,
    body: { name: 'K', email: `slam${rnd}@example.com`, category: 'ORDER', message: 'Hỏi về trạng thái đơn hàng của tôi' },
  });
  const mine = (await api('GET', '/api/support/mine', { token: c.token })).data;
  assert.ok(mine.find((x) => x.ticketId === t.data.ticketId).dueAt);
});

test('phân công: chuyển IN_PROGRESS, lọc theo người phụ trách, bỏ phân công về OPEN, trả lời thì đóng', async () => {
  const id = (await create('asg')).data.ticketId;
  const me = (await query('SELECT accountId FROM Staff LIMIT 1'))[0].accountId;
  const r = await staff('POST', `/${id}/assign`, { assigneeId: me });
  assert.equal(r.data.status, 'IN_PROGRESS');
  const mine = (await staff('GET', `?status=IN_PROGRESS&assigneeId=${me}`)).data.items.map((t) => t.ticketId);
  assert.ok(mine.includes(id));
  assert.equal((await staff('POST', `/${id}/assign`, { assigneeId: null })).data.status, 'OPEN');
  assert.equal((await staff('POST', `/${id}/assign`, { assigneeId: crypto.randomUUID() })).status, 404);
  await staff('POST', `/${id}/assign`, { assigneeId: me });
  assert.equal((await staff('POST', `/${id}/reply`, { reply: 'Đã xử lý xong yêu cầu của bạn.' })).data.status, 'CLOSED');
  assert.equal((await staff('POST', `/${id}/assign`, { assigneeId: me })).status, 409);
});

test('hội thoại: nhân viên trả lời chưa đóng, khách phản hồi mở lại, mỗi lần trả lời một email', async () => {
  const c = await newCustomer('thr');
  const id = (
    await api('POST', '/api/support', {
      token: c.token,
      body: { name: 'Khách', email: `thr${rnd}@example.com`, category: 'ORDER', message: 'Đơn của tôi chưa thấy cập nhật trạng thái' },
    })
  ).data.ticketId;
  assert.equal((await staff('POST', `/${id}/reply`, { reply: 'Chúng tôi đang kiểm tra với đơn vị vận chuyển.', close: false })).data.status, 'IN_PROGRESS');
  assert.equal((await staff('POST', `/${id}/reply`, { reply: 'Đơn đã được giao lại vào ngày mai.' })).data.status, 'CLOSED');
  const fu = await api('POST', `/api/support/mine/${id}/messages`, { token: c.token, body: { body: 'Tôi vẫn chưa nhận được hàng.' } });
  assert.equal(fu.status, 201);
  assert.equal(fu.data.status, 'OPEN');
  const thread = (await api('GET', `/api/support/mine/${id}/messages`, { token: c.token })).data;
  assert.deepEqual(
    thread.map((m) => m.authorType),
    ['CUSTOMER', 'STAFF', 'STAFF', 'CUSTOMER'],
  );
  const ids = (await query(`SELECT messageId FROM TicketMessage WHERE ticketId = ? AND authorType = 'STAFF'`, [id])).map((m) => `ticket-reply:${m.messageId}`);
  assert.equal(ids.length, 2);
  assert.equal((await query(`SELECT COUNT(*) AS n FROM EmailOutbox WHERE dedupeKey IN (?)`, [ids]))[0].n, 2);
  const other = await newCustomer('thr2');
  assert.equal((await api('POST', `/api/support/mine/${id}/messages`, { token: other.token, body: { body: 'Tin nhắn của người lạ' } })).status, 404);
  assert.equal((await staff('GET', `/${id}/messages`)).data.length, 4);
});

test('mẫu trả lời nhanh: tạo, trùng tên bị chặn, liệt kê, xóa', async () => {
  const title = `Mẫu ${rnd}`;
  const t = await staff('POST', '/templates', { title, body: 'Cảm ơn bạn đã liên hệ Bookora.' });
  assert.equal(t.status, 201);
  assert.equal((await staff('POST', '/templates', { title, body: 'Nội dung khác' })).status, 409);
  assert.ok((await staff('GET', '/templates')).data.some((x) => x.title === title));
  assert.equal((await staff('DELETE', `/templates/${t.data.templateId}`)).status, 200);
  assert.equal((await staff('DELETE', `/templates/${t.data.templateId}`)).status, 404);
});
