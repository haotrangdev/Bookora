import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const today = new Date().toISOString().slice(0, 10);
let supplierId;
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const post = (editionId, quantity, unitCost, extra = {}) =>
  api('POST', '/api/import-vouchers', { ...staff(), body: { supplierId, importDate: today, lines: [{ editionId, quantity, unitCost }], ...extra } });

before(async () => {
  await setup();
  const r = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC guard ${rnd}`, phone: '0901234567', address: '1 Lê Lợi', leadTimeDays: 3 } });
  assert.equal(r.status, 201);
  supplierId = r.data.supplierId;
});
after(teardown);

test('xác nhận phiếu nháp: nhận vượt số trên phiếu bị chặn, không đổi tồn; nhận đủ hoặc thiếu vẫn được', async () => {
  const ed = await mkEdition('Sách nhận vượt', 100000, 0);
  const d = await post(ed, 5, 40_000);
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const detail = (await api('GET', `/api/import-vouchers/${d.data.voucherId}`, staff())).data.details[0];
  const bad = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, {
    ...staff(),
    body: { lines: [{ detailId: detail.detailId, receivedQty: 6 }] },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'RECEIVED_EXCEEDS_VOUCHER');
  assert.equal(await onHand(ed), 0);
  const ok = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, {
    ...staff(),
    body: { lines: [{ detailId: detail.detailId, receivedQty: 5 }] },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(await onHand(ed), 5);
});

test('giá nhập lớn hơn giá bìa hoặc bằng 0: preview cảnh báo, nhập bị chặn trừ khi xác nhận lại', async () => {
  const ed = await mkEdition('Sách giá lạ', 100000, 0);
  const pv = await api('POST', '/api/import-vouchers/preview', {
    ...staff(),
    body: { supplierId, lines: [{ editionId: ed, quantity: 1, unitCost: 150_000 }] },
  });
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.ok(pv.data.warnings.some((w) => w.code === 'COST_ABOVE_LIST'));

  const blocked = await post(ed, 2, 150_000, { confirm: true });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.error.code, 'COST_SUSPICIOUS');
  assert.equal(await onHand(ed), 0);
  const zero = await post(ed, 2, 0, { confirm: true });
  assert.equal(zero.status, 422);
  assert.equal(zero.data.error.code, 'COST_SUSPICIOUS');

  const acked = await post(ed, 2, 150_000, { confirm: true, acknowledgeCostWarnings: true });
  assert.equal(acked.status, 201, JSON.stringify(acked.data));
  assert.equal(await onHand(ed), 2);

  const normal = await post(ed, 1, 60_000, { confirm: true });
  assert.equal(normal.status, 201, JSON.stringify(normal.data));
});

test('phiếu nháp giá bất thường: tạo nháp được, xác nhận bị chặn rồi xác nhận lại với acknowledgeCostWarnings', async () => {
  const ed = await mkEdition('Sách nháp giá lạ', 100000, 0);
  const d = await post(ed, 3, 200_000);
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const blocked = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.error.code, 'COST_SUSPICIOUS');
  const ok = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, { ...staff(), body: { acknowledgeCostWarnings: true } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(await onHand(ed), 3);
});

test('xác nhận phiếu nháp: dòng nhận 0 cuốn bị bỏ khỏi phiếu, chỉ nhập dòng còn lại', async () => {
  const [a, b] = [await mkEdition('Sách không về', 100000, 0), await mkEdition('Sách về đủ', 100000, 0)];
  const d = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: {
      supplierId,
      importDate: today,
      lines: [
        { editionId: a, quantity: 4, unitCost: 30_000 },
        { editionId: b, quantity: 3, unitCost: 50_000 },
      ],
    },
  });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const id = d.data.voucherId;
  const details = (await api('GET', `/api/import-vouchers/${id}`, staff())).data.details;
  const lineOf = (ed) => details.find((x) => x.editionId === ed);
  const ok = await api('POST', `/api/import-vouchers/${id}/confirm`, {
    ...staff(),
    body: {
      lines: [
        { detailId: lineOf(a).detailId, receivedQty: 0 },
        { detailId: lineOf(b).detailId, receivedQty: 3 },
      ],
    },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(await onHand(a), 0);
  assert.equal(await onHand(b), 3);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM ImportVoucherDetail WHERE voucherId = ?', [id]);
  assert.equal(Number(n), 1, 'dòng nhận 0 phải bị xóa khỏi phiếu');
  const [v] = await query('SELECT status, totalAmount FROM ImportVoucher WHERE voucherId = ?', [id]);
  assert.equal(v.status, 'CONFIRMED');
  assert.equal(Number(v.totalAmount), 3 * 50_000);
  const [{ moves }] = await query('SELECT COUNT(*) AS moves FROM StockMovement WHERE editionId = ?', [a]);
  assert.equal(Number(moves), 0, 'không phát sinh biến động kho cho dòng không về');
});

test('sửa phiếu nháp: thay toàn bộ dòng hàng cập nhật chi tiết và tổng tiền; dòng sai bị từ chối và giữ nguyên phiếu', async () => {
  const [a, b, c] = [await mkEdition('Sách sửa A', 100000, 0), await mkEdition('Sách sửa B', 100000, 0), await mkEdition('Sách sửa C', 100000, 0)];
  const d = await post(a, 2, 40_000);
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const id = d.data.voucherId;
  const detailsOf = async () => (await api('GET', `/api/import-vouchers/${id}`, staff())).data.details;
  const total = async () => Number((await query('SELECT totalAmount FROM ImportVoucher WHERE voucherId = ?', [id]))[0].totalAmount);
  assert.equal(await total(), 2 * 40_000);

  const bad = await api('PATCH', `/api/import-vouchers/${id}`, {
    ...staff(),
    body: { lines: [{ editionId: '00000000-0000-4000-8000-000000000000', quantity: 1, unitCost: 10_000 }] },
  });
  assert.equal(bad.status, 422, JSON.stringify(bad.data));
  assert.equal(bad.data.error.code, 'INVALID_LINES');
  assert.deepEqual(
    (await detailsOf()).map((x) => x.editionId),
    [a],
    'lỗi dòng hàng không được làm mất dòng cũ',
  );
  assert.equal(await total(), 2 * 40_000);

  const ok = await api('PATCH', `/api/import-vouchers/${id}`, {
    ...staff(),
    body: {
      lines: [
        { editionId: b, quantity: 3, unitCost: 30_000 },
        { editionId: c, quantity: 1, unitCost: 50_000 },
      ],
    },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual((await detailsOf()).map((x) => x.editionId).sort(), [b, c].sort());
  assert.equal(await total(), 3 * 30_000 + 50_000);
  assert.equal(await onHand(a), 0);
  assert.equal(await onHand(b), 0, 'phiếu nháp chưa xác nhận thì chưa nhập kho');
});

test('tạo phiếu: mã phiếu trùng trong cùng nhà cung cấp bị từ chối, khác nhà cung cấp thì được', async () => {
  const ed = await mkEdition('Sách trùng mã', 100000, 0);
  const code = `PN-DUP-${rnd}`;
  const first = await post(ed, 1, 20_000, { voucherCode: code });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const dup = await post(ed, 1, 20_000, { voucherCode: code });
  assert.equal(dup.status, 409, JSON.stringify(dup.data));
  assert.equal(dup.data.error.code, 'VOUCHER_CODE_EXISTS');
  const other = await api('POST', '/api/suppliers', {
    ...staff(),
    body: { name: `NCC khác ${rnd}`, phone: '0901234568', address: '2 Lê Lợi', leadTimeDays: 3 },
  });
  assert.equal(other.status, 201, JSON.stringify(other.data));
  const sameCode = await post(ed, 1, 20_000, { voucherCode: code, supplierId: other.data.supplierId });
  assert.equal(sameCode.status, 201, JSON.stringify(sameCode.data));
});
