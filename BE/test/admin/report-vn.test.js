import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, placeOrder, mkEdition, query } from '../helpers.js';
import { isoDateVN, ymdVN } from '../../src/utils/date.js';
import { datedCode } from '../../src/utils/security.js';

after(teardown);

const A = () => ({ token: ctx.adminToken });
const S = () => ({ token: ctx.staffToken });
const Y = 2040 + Math.floor(Math.random() * 50);
const net = (o) => o.subtotal - o.discountAmount;

async function completeOrder(qty, completedAtUtc) {
  const { order } = await placeOrder('COD', { qty });
  await query(`UPDATE Orders SET orderStatus = 'COMPLETED', completedAt = ? WHERE orderId = ?`, [completedAtUtc, order.orderId]);
  return order;
}

let o1, o2, o3, o4, p2, p4;

before(async () => {
  await setup();
  await query('UPDATE Orders SET completedAt = completedAt - INTERVAL 70 YEAR WHERE YEAR(completedAt) = ?', [Y]);
  await query('UPDATE PosSale SET createdAt = createdAt - INTERVAL 70 YEAR WHERE YEAR(createdAt) = ?', [Y]);
  o1 = await completeOrder(1, `${Y}-03-31 16:30:00`);
  o2 = await completeOrder(2, `${Y}-03-31 17:30:00`);
  o3 = await completeOrder(3, `${Y}-04-01 16:30:00`);
  o4 = await completeOrder(4, `${Y}-04-01 17:30:00`);
  const editionId = await mkEdition('Sách quầy VN', 50000, 50);
  const sale = async (qty, at) => {
    const r = await api('POST', '/api/staff/pos/sales', { ...S(), body: { paymentMethod: 'CASH', lines: [{ editionId, quantity: qty }] } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    await query('UPDATE PosSale SET createdAt = ? WHERE saleId = ?', [at, r.data.saleId]);
    return Number(r.data.totalAmount);
  };
  p2 = await sale(1, `${Y}-03-31 17:30:00`);
  p4 = await sale(2, `${Y}-04-01 17:30:00`);
});

test('helper ngày VN: 00:30 VN thuộc ngày mới dù UTC còn ngày cũ', () => {
  const d = new Date(`${Y}-03-31T17:30:00Z`);
  assert.equal(isoDateVN(d), `${Y}-04-01`);
  assert.equal(ymdVN(d), `${Y}0401`);
  assert.equal(isoDateVN(new Date(`${Y}-03-31T16:30:00Z`)), `${Y}-03-31`);
});

test('báo cáo doanh thu theo ngày: 23:30 và 00:30 VN rơi vào đúng ngày VN, ngoài khoảng bị loại', async () => {
  const r = await api('GET', `/api/admin/reports/revenue?from=${Y}-03-31&to=${Y}-04-01&groupBy=day`, A());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rows = Object.fromEntries(r.data.rows.map((x) => [x.group, x]));
  assert.deepEqual(Object.keys(rows).sort(), [`${Y}-03-31`, `${Y}-04-01`]);
  assert.equal(Number(rows[`${Y}-03-31`].revenue), net(o1));
  assert.equal(Number(rows[`${Y}-04-01`].revenue), net(o2) + net(o3));
  assert.equal(Number(rows[`${Y}-04-01`].orders), 2);
});

test('báo cáo doanh thu theo tháng: đơn 00:30 ngày 1 giờ VN thuộc tháng mới', async () => {
  const r = await api('GET', `/api/admin/reports/revenue?from=${Y}-03-31&to=${Y}-04-01&groupBy=month`, A());
  const rows = Object.fromEntries(r.data.rows.map((x) => [x.group, Number(x.revenue)]));
  assert.deepEqual(rows, { [`${Y}-03`]: net(o1), [`${Y}-04`]: net(o2) + net(o3) });
});

test('khoảng from/to tính theo ngày VN: from=ngày 1 gồm 00:30 VN, loại 23:30 VN hôm trước và 00:30 VN hôm sau', async () => {
  const day = await api('GET', `/api/admin/reports/revenue?from=${Y}-04-01&to=${Y}-04-01&groupBy=day`, A());
  assert.deepEqual(
    day.data.rows.map((x) => [x.group, Number(x.revenue)]),
    [[`${Y}-04-01`, net(o2) + net(o3)]],
  );
  const cat = await api('GET', `/api/admin/reports/revenue?from=${Y}-04-01&to=${Y}-04-01&groupBy=category`, A());
  const [{ units }] = await query(`SELECT SUM(quantity) AS units FROM OrderItem WHERE orderId IN (?, ?)`, [o2.orderId, o3.orderId]);
  assert.equal(
    cat.data.rows.reduce((s, x) => s + Number(x.units), 0),
    Number(units),
  );
  const best = await api('GET', `/api/admin/reports/best-sellers?from=${Y}-04-02&to=${Y}-04-02&limit=5`, A());
  assert.deepEqual(
    best.data.map((x) => Number(x.units)),
    [4, 2],
  );
});

test('doanh thu gộp (bán + quầy): kỳ và nhóm ngày/tháng theo giờ VN', async () => {
  const day = await api('GET', `/api/admin/reports/revenue-summary?from=${Y}-03-31&to=${Y}-04-01&groupBy=day`, A());
  const rows = Object.fromEntries(day.data.rows.map((x) => [x.period, x]));
  assert.deepEqual(Object.keys(rows).sort(), [`${Y}-03-31`, `${Y}-04-01`]);
  assert.equal(rows[`${Y}-03-31`].onlineSale, net(o1));
  assert.equal(rows[`${Y}-03-31`].pos, 0);
  assert.equal(rows[`${Y}-04-01`].onlineSale, net(o2) + net(o3));
  assert.equal(rows[`${Y}-04-01`].pos, p2);

  const month = await api('GET', `/api/admin/reports/revenue-summary?from=${Y}-03-31&to=${Y}-04-01&groupBy=month`, A());
  const m = Object.fromEntries(month.data.rows.map((x) => [x.period, x]));
  assert.equal(m[`${Y}-03`].onlineSale, net(o1));
  assert.equal(m[`${Y}-04`].pos, p2);
  assert.equal(month.data.totals.pos, p2);

  const next = await api('GET', `/api/admin/reports/revenue-summary?from=${Y}-04-02&to=${Y}-04-02&groupBy=day`, A());
  assert.deepEqual(
    next.data.rows.map((x) => [x.period, x.onlineSale, x.pos]),
    [[`${Y}-04-02`, net(o4), p4]],
  );
});

test('phiếu nhập: ngày "hôm nay" theo giờ VN hợp lệ lúc 00:30 VN (UTC vẫn là hôm qua); mã phiếu mang ngày VN', async () => {
  const nowVn = new Date();
  const vnToday = isoDateVN(nowVn);
  const [y, m, d] = vnToday.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d, 0, 30) - 7 * 3600_000);
  mock.timers.enable({ apis: ['Date'], now: at });
  try {
    assert.match(datedCode('PN'), new RegExp(`^PN${vnToday.replaceAll('-', '')}-`));
    const sup = await api('POST', '/api/suppliers', {
      ...S(),
      body: { name: `NCC VN ${Math.random()}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays: 5 },
    });
    const editionId = await mkEdition('Sách nhập VN', 50000, 0);
    const r = await api('POST', '/api/import-vouchers', {
      ...S(),
      body: { supplierId: sup.data.supplierId, importDate: vnToday, lines: [{ editionId, quantity: 1, unitCost: 1000 }] },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(
      (
        await api('POST', '/api/import-vouchers', {
          ...S(),
          body: { supplierId: sup.data.supplierId, importDate: '2999-01-01', lines: [{ editionId, quantity: 1, unitCost: 1000 }] },
        })
      ).status,
      400,
    );
  } finally {
    mock.timers.reset();
  }
});

test('báo cáo tuổi tồn kho trả bucket và doanh thu theo NXB chạy được', async () => {
  const aging = await api('GET', '/api/admin/reports/stock-aging?limit=5', { token: ctx.adminToken });
  assert.equal(aging.status, 200);
  assert.deepEqual(
    aging.data.buckets.map((b) => b.label),
    ['0-30', '31-90', '91-180', '181+'],
  );
  const pub = await api('GET', '/api/admin/reports/revenue?groupBy=publisher', { token: ctx.adminToken });
  assert.equal(pub.status, 200);
  assert.ok(Array.isArray(pub.data.rows));
});

test('báo cáo đổi trả trả về tỷ lệ và nhóm theo lý do', async () => {
  const r = await api('GET', '/api/admin/reports/returns?limit=5', { token: ctx.adminToken });
  assert.equal(r.status, 200);
  assert.equal(typeof r.data.requestRatePercent, 'number');
  assert.ok(Array.isArray(r.data.byReason) && Array.isArray(r.data.editions));
});
