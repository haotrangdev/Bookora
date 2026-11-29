import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, rnd } from '../helpers.js';
import { isoDateVN } from '../../src/utils/date.js';

let supplierId, edition;
const staff = () => ({ token: ctx.staffToken });
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const newSupplier = async (tag) => {
  const r = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC ${tag} ${rnd}`, phone: '0901234567', address: '1 Nguyễn Huệ, Q1' } });
  assert.equal(r.status, 201);
  return r.data.supplierId;
};

async function confirmed({ importDate = isoDateVN(), dueDate, qty = 1, unitCost = 100_000, sup = supplierId } = {}) {
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId: sup, importDate, dueDate, lines: [{ editionId: edition, quantity: qty, unitCost }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c = await api('POST', `/api/import-vouchers/${r.data.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  return r.data.voucherId;
}
const paid = async (id) => Number((await query('SELECT paidAmount FROM ImportVoucher WHERE voucherId = ?', [id]))[0].paidAmount);
const pay = (sup, body) => api('POST', `/api/suppliers/${sup}/payments`, { ...staff(), body });

before(async () => {
  await setup();
  edition = await mkEdition('Sách sổ công nợ', 100000, 0);
  supplierId = await newSupplier('sổ');
});
after(teardown);

test('trả gộp không chỉ phiếu: phân bổ theo hạn trả cũ nhất trước, ghi hình thức và mã giao dịch', async () => {
  const sup = await newSupplier('gộp');
  const late = await confirmed({ sup, importDate: '2026-01-05', dueDate: '2026-02-04', qty: 3 });
  const early = await confirmed({ sup, importDate: '2026-01-02', dueDate: '2026-01-20', qty: 2 });
  const last = await confirmed({ sup, importDate: '2026-01-10', dueDate: '2026-03-01', qty: 1 });

  const r = await pay(sup, { amount: 350_000, method: 'BANK_TRANSFER', reference: 'FT26001', paidAt: '2026-02-01' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(
    r.data.allocations.map((a) => [a.voucherId, a.amount]),
    [
      [early, 200_000],
      [late, 150_000],
    ],
  );
  assert.equal(r.data.owed, 250_000);
  assert.equal(await paid(early), 200_000);
  assert.equal(await paid(late), 150_000);
  assert.equal(await paid(last), 0);
  const rows = await query('SELECT method, reference, batchId FROM SupplierPayment WHERE batchId = ?', [r.data.batchId]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.method === 'BANK_TRANSFER' && x.reference === 'FT26001'));

  const over = await pay(sup, { amount: 250_001, paidAt: '2026-02-01' });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'PAYMENT_EXCEEDS_DEBT');
  assert.equal(over.data.error.details.owed, 250_000);
  assert.equal((await pay(sup, { amount: 1000, method: 'MOMO' })).status, 400);
  assert.equal((await pay(sup, { amount: 250_000, paidAt: '2026-02-01' })).status, 201);
  assert.equal((await pay(sup, { amount: 1, paidAt: '2026-02-01' })).status, 422);
});

test('ngày chi: không ở tương lai, không trước ngày nhập; trả gộp bỏ qua phiếu nhập sau ngày chi', async () => {
  const sup = await newSupplier('ngày');
  const old = await confirmed({ sup, importDate: '2026-03-01', dueDate: '2026-03-31' });
  const recent = await confirmed({ sup, importDate: '2026-03-20', dueDate: '2026-04-19' });

  const future = await pay(sup, { voucherId: old, amount: 1000, paidAt: day(3) });
  assert.equal(future.status, 422);
  assert.equal(future.data.error.code, 'PAID_IN_FUTURE');
  const before = await pay(sup, { voucherId: recent, amount: 1000, paidAt: '2026-03-10' });
  assert.equal(before.status, 422);
  assert.equal(before.data.error.code, 'PAID_BEFORE_IMPORT');

  const r = await pay(sup, { amount: 150_000, paidAt: '2026-03-10' });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.details.owed, 100_000);
  const ok = await pay(sup, { amount: 100_000, paidAt: '2026-03-10' });
  assert.equal(ok.status, 201);
  assert.deepEqual(
    ok.data.allocations.map((a) => a.voucherId),
    [old],
  );
  assert.equal(await paid(recent), 0);
});

test('hủy khoản trả nhầm: hoàn lại công nợ cả đợt, không hủy hai lần, cần lý do và quyền', async () => {
  const sup = await newSupplier('hủy');
  const a = await confirmed({ sup, dueDate: day(10), qty: 2 });
  const b = await confirmed({ sup, dueDate: day(20), qty: 1 });
  const r = await pay(sup, { amount: 250_000 });
  assert.equal(r.status, 201);
  const [first] = r.data.allocations;

  assert.equal((await api('POST', `/api/suppliers/${sup}/payments/${first.paymentId}/void`, { ...staff(), body: {} })).status, 400);
  const customer = await newCustomer('void');
  assert.equal(
    (await api('POST', `/api/suppliers/${sup}/payments/${first.paymentId}/void`, { token: customer.token, body: { reason: 'Nhập nhầm' } })).status,
    403,
  );
  const other = await newSupplier('khác');
  assert.equal((await api('POST', `/api/suppliers/${other}/payments/${first.paymentId}/void`, { ...staff(), body: { reason: 'Nhập nhầm' } })).status, 404);

  const v = await api('POST', `/api/suppliers/${sup}/payments/${first.paymentId}/void`, { ...staff(), body: { reason: 'Nhập nhầm số tiền' } });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal(v.data.voided, 2);
  assert.equal(v.data.amount, 250_000);
  assert.equal(await paid(a), 0);
  assert.equal(await paid(b), 0);

  const again = await api('POST', `/api/suppliers/${sup}/payments/${first.paymentId}/void`, { ...staff(), body: { reason: 'Hủy lại' } });
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'PAYMENT_ALREADY_VOIDED');

  const list = await api('GET', `/api/suppliers/${sup}/payments`, staff());
  assert.ok(list.data.items.length === 2 && list.data.items.every((p) => p.voidedAt && p.voidReason === 'Nhập nhầm số tiền'));
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType = 'IMPORT_VOUCHER' AND action = 'VOID_PAY' AND entityId IN (?, ?)`, [a, b]);
  assert.equal(n, 2);
  assert.equal((await pay(sup, { amount: 300_000 })).status, 201);
});

test('khoản trừ nợ do trả hàng NCC không hủy được bằng API thanh toán', async () => {
  const sup = await newSupplier('trả hàng');
  const id = await confirmed({ sup, qty: 5, unitCost: 40_000 });
  const d = await api('POST', '/api/supplier-returns', {
    ...staff(),
    body: { supplierId: sup, voucherId: id, reason: 'Lỗi in', lines: [{ editionId: edition, quantity: 1 }] },
  });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  assert.equal((await api('POST', `/api/supplier-returns/${d.data.returnId}/confirm`, { ...staff(), body: {} })).status, 200);
  const [credit] = await query('SELECT paymentId FROM SupplierPayment WHERE returnId = ?', [d.data.returnId]);
  const v = await api('POST', `/api/suppliers/${sup}/payments/${credit.paymentId}/void`, { ...staff(), body: { reason: 'Thử hủy' } });
  assert.equal(v.status, 409);
  assert.equal(v.data.error.code, 'PAYMENT_FROM_RETURN');
  assert.equal(await paid(id), 40_000);
});

test('sao kê công nợ: số dư đầu kỳ, phát sinh tăng giảm theo ngày, bỏ khoản đã hủy, số dư cuối khớp công nợ', async () => {
  const sup = await newSupplier('sao kê');
  const jan = await confirmed({ sup, importDate: '2026-01-10', dueDate: '2026-02-09', qty: 4 });
  await pay(sup, { voucherId: jan, amount: 100_000, paidAt: '2026-01-25', method: 'CASH' });
  const feb = await confirmed({ sup, importDate: '2026-02-05', dueDate: '2026-03-07', qty: 2 });
  const wrong = await pay(sup, { voucherId: feb, amount: 50_000, paidAt: '2026-02-10' });
  const real = await pay(sup, { voucherId: jan, amount: 120_000, paidAt: '2026-02-12', method: 'BANK_TRANSFER', reference: 'FT77' });
  assert.equal(
    (await api('POST', `/api/suppliers/${sup}/payments/${wrong.data.paymentId}/void`, { ...staff(), body: { reason: 'Chi nhầm phiếu' } })).status,
    200,
  );

  const s = await api('GET', `/api/suppliers/${sup}/statement?from=2026-02-01&to=2026-02-28`, staff());
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.opening, 300_000);
  assert.deepEqual(
    s.data.entries.map((e) => [e.date, e.kind, e.increase, e.decrease, e.balance]),
    [
      ['2026-02-05', 'IMPORT', 200_000, 0, 500_000],
      ['2026-02-12', 'PAYMENT', 0, 120_000, 380_000],
    ],
  );
  assert.equal(s.data.entries[1].reference, 'FT77');
  assert.equal(s.data.entries[1].paymentId, real.data.paymentId);
  assert.equal(s.data.totalIncrease, 200_000);
  assert.equal(s.data.totalDecrease, 120_000);
  assert.equal(s.data.closing, 380_000);

  const debts = await api('GET', `/api/suppliers/${sup}/debts`, staff());
  assert.equal(debts.data.owed, s.data.closing);

  const bad = await api('GET', `/api/suppliers/${sup}/statement?from=2026-03-01&to=2026-02-01`, staff());
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'INVALID_RANGE');
  assert.equal((await api('GET', `/api/suppliers/${sup}/statement`, { token: (await newCustomer('st')).token })).status, 403);
  assert.equal((await api('GET', `/api/suppliers/${crypto.randomUUID()}/statement`, staff())).status, 404);
});
