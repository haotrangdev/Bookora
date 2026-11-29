import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, rnd } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { remindSupplierDebts } from '../../src/modules/supplier/index.js';
import { isoDateVN } from '../../src/utils/date.js';

let supplierId, edition;
const staff = () => ({ token: ctx.staffToken });
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function confirmed({ importDate = isoDateVN(), dueDate, qty = 10, unitCost = 50_000, sup = supplierId } = {}) {
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId: sup, importDate, dueDate, lines: [{ editionId: edition, quantity: qty, unitCost }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c = await api('POST', `/api/import-vouchers/${r.data.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  return r.data.voucherId;
}
const voucherRow = async (id) => (await query('SELECT * FROM ImportVoucher WHERE voucherId = ?', [id]))[0];
const pay = (voucherId, amount, extra = {}) => api('POST', `/api/suppliers/${supplierId}/payments`, { ...staff(), body: { voucherId, amount, ...extra } });
const setOwner = async (v) => {
  await query(`UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'OWNER_EMAIL'`, [v]);
  invalidateParams();
};
const mails = async (key) => (await query('SELECT * FROM EmailOutbox WHERE dedupeKey = ?', [key])).length;

before(async () => {
  await setup();
  edition = await mkEdition('Sách công nợ NCC', 100000, 0);
  const sup = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC nợ ${rnd}`, phone: '0901234567', address: '1 Nguyễn Huệ, Q1' } });
  assert.equal(sup.status, 201);
  supplierId = sup.data.supplierId;
});
after(async () => {
  await setOwner('');
  await teardown();
});

test('hạn trả: mặc định importDate + 30 ngày khi xác nhận, giữ hạn đã nhập, không được trước ngày nhập', async () => {
  const id = await confirmed({ importDate: '2026-01-01' });
  assert.equal((await voucherRow(id)).dueDate.toISOString().slice(0, 10), '2026-01-31');
  const id2 = await confirmed({ importDate: '2026-01-01', dueDate: '2026-02-15' });
  assert.equal((await voucherRow(id2)).dueDate.toISOString().slice(0, 10), '2026-02-15');
  const bad = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: '2026-01-10', dueDate: '2026-01-05', lines: [{ editionId: edition, quantity: 1, unitCost: 1000 }] },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'DUE_BEFORE_IMPORT');
  const d = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: '2026-01-10', lines: [{ editionId: edition, quantity: 1, unitCost: 1000 }] },
  });
  const upd = await api('PATCH', `/api/import-vouchers/${d.data.voucherId}`, { ...staff(), body: { dueDate: '2026-01-09' } });
  assert.equal(upd.status, 422);
});

test('ghi thanh toán: trả từng phần, không vượt công nợ, ghi lịch sử và nhật ký', async () => {
  const id = await confirmed({ qty: 10, unitCost: 50_000 });
  let r = await pay(id, 200_000, { note: 'Đợt 1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.paidAmount, 200_000);
  assert.equal(r.data.owed, 300_000);
  r = await pay(id, 300_001);
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'PAYMENT_EXCEEDS_DEBT');
  assert.equal((await voucherRow(id)).paidAmount, 200_000);
  assert.equal((await pay(id, 0)).status, 400);
  assert.equal((await pay(id, 300_000, { paidAt: isoDateVN() })).status, 201);
  assert.equal((await pay(id, 1)).status, 422);

  const list = await api('GET', `/api/suppliers/${supplierId}/payments`, staff());
  assert.equal(list.status, 200);
  const mine = list.data.items.filter((p) => p.voucherId === id);
  assert.deepEqual(mine.map((p) => p.amount).sort(), [200_000, 300_000]);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType='IMPORT_VOUCHER' AND entityId=? AND action='PAY'`, [id]);
  assert.equal(n, 2);
});

test('thanh toán bị chặn: phiếu nháp, phiếu của NCC khác, khách và người chưa đăng nhập', async () => {
  const draft = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: isoDateVN(), lines: [{ editionId: edition, quantity: 1, unitCost: 1000 }] },
  });
  const r = await pay(draft.data.voucherId, 1000);
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'VOUCHER_NOT_CONFIRMED');

  const other = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC khác ${rnd}`, phone: '0907654321', address: '2 Lê Lợi' } });
  const id = await confirmed();
  const wrong = await api('POST', `/api/suppliers/${other.data.supplierId}/payments`, { ...staff(), body: { voucherId: id, amount: 1000 } });
  assert.equal(wrong.status, 404);

  assert.equal((await api('POST', `/api/suppliers/${supplierId}/payments`, { body: { voucherId: id, amount: 1000 } })).status, 401);
  const customer = await newCustomer('debt');
  assert.equal((await api('POST', `/api/suppliers/${supplierId}/payments`, { token: customer.token, body: { voucherId: id, amount: 1000 } })).status, 403);
  assert.equal((await api('GET', '/api/suppliers/debts', { token: customer.token })).status, 403);
});

test('công nợ theo NCC: tách quá hạn / chưa đến hạn, phiếu đã trả hết biến mất, lọc quá hạn', async () => {
  const sup = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC số liệu ${rnd}`, phone: '0911222333', address: '3 Hai Bà Trưng' } });
  const sid = sup.data.supplierId;
  const late = await confirmed({ sup: sid, importDate: '2026-01-01', dueDate: '2026-01-10', qty: 4, unitCost: 25_000 });
  await confirmed({ sup: sid, dueDate: day(20), qty: 2, unitCost: 10_000 });
  const paid = await confirmed({ sup: sid, dueDate: '2026-01-20', qty: 1, unitCost: 5_000, importDate: '2026-01-02' });
  assert.equal((await api('POST', `/api/suppliers/${sid}/payments`, { ...staff(), body: { voucherId: paid, amount: 5_000 } })).status, 201);
  assert.equal((await api('POST', `/api/suppliers/${sid}/payments`, { ...staff(), body: { voucherId: late, amount: 40_000 } })).status, 201);

  const detail = await api('GET', `/api/suppliers/${sid}/debts`, staff());
  assert.equal(detail.status, 200);
  assert.equal(detail.data.vouchers.length, 2);
  assert.equal(detail.data.owed, 60_000 + 20_000);
  assert.equal(detail.data.overdueAmount, 60_000);
  assert.deepEqual(
    detail.data.vouchers.map((v) => v.overdue),
    [true, false],
  );

  const all = await api('GET', '/api/suppliers/debts', staff());
  const row = all.data.items.find((i) => i.supplierId === sid);
  assert.equal(row.owed, 80_000);
  assert.equal(row.overdueAmount, 60_000);
  assert.equal(row.voucherCount, 2);

  const overdue = await api('GET', '/api/suppliers/debts?overdueOnly=1', staff());
  assert.ok(overdue.data.items.every((i) => i.overdueAmount > 0));
  assert.ok(overdue.data.items.some((i) => i.supplierId === sid));

  const final = await api('POST', `/api/suppliers/${sid}/payments`, { ...staff(), body: { voucherId: late, amount: 60_000 } });
  assert.equal(final.status, 201);
  const after = await api('GET', '/api/suppliers/debts?overdueOnly=1', staff());
  assert.ok(!after.data.items.some((i) => i.supplierId === sid));
  assert.equal((await api('GET', `/api/suppliers/${sid}/debts`, staff())).data.vouchers.length, 1);
});

test('job nhắc hạn: một email gộp mỗi ngày, bỏ qua khi chưa có OWNER_EMAIL hoặc không có phiếu tới hạn', async () => {
  const sup = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC nhắc ${rnd}`, phone: '0933444555', address: '4 Pasteur' } });
  const sid = sup.data.supplierId;
  await query(`UPDATE ImportVoucher SET dueDate = '2999-01-01' WHERE status='CONFIRMED' AND paidAmount < totalAmount`);
  await confirmed({ sup: sid, importDate: '2026-01-01', dueDate: '2026-01-05' });
  await confirmed({ sup: sid, dueDate: day(2) });
  await confirmed({ sup: sid, dueDate: day(10) });

  const key = `supplier-debt:${isoDateVN()}`;
  await query('DELETE FROM EmailOutbox WHERE dedupeKey = ?', [key]);
  await setOwner('');
  assert.equal(await remindSupplierDebts(), 0);
  assert.equal(await mails(key), 0);

  await setOwner('chu@shop.vn');
  assert.equal(await remindSupplierDebts(), 2);
  assert.equal(await remindSupplierDebts(), 2);
  assert.equal(await mails(key), 1);
  const [mail] = await query('SELECT * FROM EmailOutbox WHERE dedupeKey = ?', [key]);
  assert.equal(mail.toEmail, 'chu@shop.vn');
  assert.match(mail.body, /Quá hạn/);
  assert.match(mail.body, /Sắp đến hạn/);
  assert.match(mail.body, new RegExp(`NCC nhắc ${rnd}`));

  await query(`UPDATE ImportVoucher SET dueDate = '2999-01-01' WHERE supplierId = ?`, [sid]);
  await query('DELETE FROM EmailOutbox WHERE dedupeKey = ?', [key]);
  assert.equal(await remindSupplierDebts(), 0);
  assert.equal(await mails(key), 0);
});

test('hạn trả riêng theo NCC: có thì dùng, để trống thì dùng tham số chung, hạn nhập tay vẫn thắng', async () => {
  const mk = async (extra) =>
    (await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC hạn ${Math.random()}`, phone: '0901234567', address: '1 Lê Lợi', ...extra } })).data
      .supplierId;
  const short = await mk({ paymentTermDays: 7 });
  const dflt = await mk({});
  const due = async (sup, extra = {}) => (await voucherRow(await confirmed({ importDate: '2026-03-01', sup, ...extra }))).dueDate.toISOString().slice(0, 10);
  assert.equal(await due(short), '2026-03-08');
  assert.equal(await due(dflt), '2026-03-31');
  assert.equal(await due(short, { dueDate: '2026-04-20' }), '2026-04-20');
  assert.equal((await api('PATCH', `/api/suppliers/${short}`, { ...staff(), body: { paymentTermDays: 400 } })).status, 400);
  assert.equal((await api('PATCH', `/api/suppliers/${short}`, { ...staff(), body: { paymentTermDays: null } })).status, 200);
  assert.equal(await due(short), '2026-03-31');
});
