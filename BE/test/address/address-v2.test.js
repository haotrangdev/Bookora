import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, newCustomer, api, ctx, query, ghn, ghnV2, uuid } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { invalidateParams } from '../../src/lib/params.js';
import { syncGhnCatalogV2 } from '../../src/modules/geo/index.js';

const PID = 1_000_001;
const wards = (n, prefix = 'Phường') => Array.from({ length: n }, (_, i) => ({ _id: 2_000_000 + i, name: `${prefix} ${i + 1}`, parent_id: PID, status: 1 }));

before(async () => {
  await setup();
  ghnV2.provinces = [
    { _id: PID, name: 'Hồ Chí Minh', status: 1 },
    { _id: PID + 1, name: 'Tỉnh Đã Xóa', status: 10 },
  ];
  ghnV2.wards = { [PID]: wards(450), [PID + 1]: wards(2) };
});
beforeEach(async () => {
  resetGhn();
  await setParam(1);
});
after(async () => {
  await setParam(0);
  await teardown();
});

const setParam = async (v) => {
  await query("UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'ADDRESS_MODEL_V2'", [String(v)]);
  invalidateParams();
};
const v2 = (n = 0) => ({ receiverName: 'Nguyễn A', phone: '0912345678', detail: '12 Lê Lợi', ghnProvinceId: PID, ghnWardCode: String(2_000_000 + n) });
const addAddr = (token, body) => api('POST', '/api/addresses', { token, body });

test('đồng bộ danh mục 2 cấp: phân trang 200/lần, bỏ mục đã xóa, danh sách công khai', async () => {
  const res = await syncGhnCatalogV2(null);
  assert.deepEqual([res.provinces, res.wards], [1, 450]);
  const pages = ghn.calls.filter((c) => c.path === '/v3/master-data/ward/all-by-province-id').map((c) => c.body.offset);
  assert.deepEqual(pages, ['0', '200', '400']);
  const prov = (await api('GET', '/api/geo/v2/provinces')).data.items;
  assert.deepEqual(prov, [{ provinceId: PID, name: 'Hồ Chí Minh' }]);
  const w = (await api('GET', `/api/geo/v2/provinces/${PID}/wards`)).data.items;
  assert.equal(w.length, 450);
  assert.equal(typeof w[0].wardCode, 'string');
});

test('địa chỉ 2 cấp: lưu không quận/huyện, tên lấy theo danh mục; sai tỉnh/phường bị chặn; sửa được; công tắc tắt thì từ chối', async () => {
  const c = await newCustomer('v2');
  const made = await addAddr(c.token, v2(4));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.deepEqual([made.data.province, made.data.district, made.data.ward, made.data.ghnDistrictId], ['Hồ Chí Minh', null, 'Phường 5', null]);

  assert.equal((await addAddr(c.token, { ...v2(), ghnWardCode: '999' })).data.error.code, 'ADDRESS_NOT_IN_GHN');
  assert.equal((await addAddr(c.token, { ...v2(), ghnWardCode: 'abc' })).data.error.code, 'ADDRESS_NOT_IN_GHN');
  assert.equal((await addAddr(c.token, { ...v2(), ghnProvinceId: PID + 7 })).data.error.code, 'ADDRESS_NOT_IN_GHN');

  const upd = await api('PATCH', `/api/addresses/${made.data.addressId}`, { token: c.token, body: { ghnProvinceId: PID, ghnWardCode: String(2_000_009) } });
  assert.equal(upd.data.ward, 'Phường 10');
  assert.equal((await api('PATCH', `/api/addresses/${made.data.addressId}`, { token: c.token, body: { ghnWardCode: '2000001' } })).status, 400);

  await setParam(0);
  assert.equal((await addAddr(c.token, v2())).data.error.code, 'ADDRESS_MODEL_DISABLED');
});

test('địa chỉ 3 cấp cũ vẫn dùng được song song khi bật 2 cấp', async () => {
  const c = await newCustomer('v2legacy');
  const [a] = await query('SELECT ghnDistrictId, district FROM Address WHERE addressId = ?', [c.addressId]);
  assert.ok(a.ghnDistrictId > 0 && a.district);
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 1 } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q.status, 200);
  assert.ok(ghn.calls.some((x) => x.path === '/v2/shipping-order/fee'));
  assert.ok(!ghn.calls.some((x) => x.path === '/v2/shipping-order/preview'));
});

test('báo giá và đặt đơn với địa chỉ 2 cấp: phí lấy từ preview, vận đơn tạo theo tên với is_new_to_address', async () => {
  const c = await newCustomer('v2o');
  const addr = (await addAddr(c.token, v2(1))).data;
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 1 } });
  ghn.fee = 31000;
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: addr.addressId } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.ok(ghn.calls.some((x) => x.path === '/v2/shipping-order/preview' && x.body.is_new_to_address === true && x.body.to_ward_name === 'Phường 2'));
  assert.ok(!ghn.calls.some((x) => x.path === '/v2/shipping-order/fee'));
  assert.equal(q.data.ghnFee, 31000);

  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: addr.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  await query("UPDATE Orders SET orderStatus = 'CONFIRMED' WHERE orderId = ?", [o.data.orderId]);
  await ensureShipment(o.data.orderId);
  const body = ghn.calls.filter((x) => x.path === '/v2/shipping-order/create').at(-1).body;
  assert.equal(body.is_new_to_address, true);
  assert.equal(body.to_district_id, undefined);
  assert.equal(body.to_ward_code, undefined);
  assert.deepEqual([body.to_ward_name, body.to_province_name], ['Phường 2', 'Hồ Chí Minh']);
  assert.ok(!body.to_address.includes('null'));
});

test('khách vãng lai đặt đơn bằng địa chỉ 2 cấp: snapshot không có quận/huyện', async () => {
  for (const [k, v] of Object.entries({
    GUEST_ORDER_ENABLED: '1',
    GUEST_PHONE_OTP_REQUIRED: '0',
    GUEST_OPEN_ORDERS_MAX: '0',
    GUEST_ORDER_PER_DAY_PHONE: '0',
    GUEST_COD_MAX_AMOUNT: '1000000',
    GUEST_COD_BLOCK_AFTER: '1',
  }))
    await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
  const cookie = `cart_sid=${uuid()}`;
  const add = await api('POST', '/api/cart/items', { headers: { cookie }, body: { editionId: ctx.edition, quantity: 1 } });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  const p = {
    phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    name: 'Khách Vãng Lai',
    address: { detail: '1 Nguyễn Huệ', ghnProvinceId: PID, ghnWardCode: String(2_000_002) },
  };
  const q = await api('POST', '/api/guest/checkout/quote', { headers: { cookie }, body: p });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  const r = await api('POST', '/api/guest/orders', {
    headers: { cookie, 'idempotency-key': `gk-${uuid()}` },
    body: { ...p, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const [o] = await query('SELECT shippingAddressSnapshot AS s FROM Orders WHERE orderId = ?', [r.data.orderId]);
  assert.deepEqual([o.s.district, o.s.ghnDistrictId, o.s.ward, o.s.province], [null, null, 'Phường 3', 'Hồ Chí Minh']);
});

test('đồng bộ lại: phường bị đổi tên hoặc biến mất thì địa chỉ 2 cấp cần xác nhận lại', async () => {
  const c = await newCustomer('v2sync');
  const keep = (await addAddr(c.token, v2(10))).data;
  const renamed = (await addAddr(c.token, v2(11))).data;
  const gone = (await addAddr(c.token, v2(12))).data;
  ghnV2.wards[PID] = wards(450)
    .filter((w) => w._id !== 2_000_012)
    .map((w) => (w._id === 2_000_011 ? { ...w, name: 'Phường Mới' } : w));
  const res = await syncGhnCatalogV2(null);
  assert.ok(res.addressesNeedConfirm >= 2);
  const flag = async (a) => (await query('SELECT needsConfirm FROM Address WHERE addressId = ?', [a.addressId]))[0].needsConfirm;
  assert.deepEqual([await flag(keep), await flag(renamed), await flag(gone)], [0, 1, 1]);
  const ok = await api('POST', `/api/addresses/${renamed.addressId}/confirm`, { token: c.token });
  assert.equal(ok.data.ward, 'Phường Mới');
});

test('gợi ý chuyển địa chỉ 3 cấp cũ sang 2 cấp theo tên, rồi chuyển bằng PATCH', async () => {
  ghnV2.wards[PID] = wards(450);
  await syncGhnCatalogV2(null);
  const c = await newCustomer('v2conv');
  await query("UPDATE Address SET province = 'Thành phố Hồ Chí Minh', district = 'Quận 3', ward = 'Phường 3' WHERE addressId = ?", [c.addressId]);
  const sug = await api('GET', `/api/addresses/${c.addressId}/v2-suggestions`, { token: c.token });
  assert.equal(sug.status, 200, JSON.stringify(sug.data));
  assert.equal(sug.data.province.provinceId, PID);
  assert.deepEqual(
    sug.data.wards.map((w) => w.name),
    ['Phường 3'],
  );

  await query("UPDATE Address SET ward = 'Phường Không Có' WHERE addressId = ?", [c.addressId]);
  assert.deepEqual((await api('GET', `/api/addresses/${c.addressId}/v2-suggestions`, { token: c.token })).data.wards, []);

  const done = await api('PATCH', `/api/addresses/${c.addressId}`, {
    token: c.token,
    body: { ghnProvinceId: PID, ghnWardCode: sug.data.wards[0]?.wardCode ?? String(2_000_002) },
  });
  assert.deepEqual([done.status, done.data.district, done.data.ghnDistrictId], [200, null, null]);
  assert.equal((await api('GET', `/api/addresses/${c.addressId}/v2-suggestions`, { token: c.token })).data.error.code, 'ADDRESS_ALREADY_V2');

  const c2 = await newCustomer('v2conv2');
  await setParam(0);
  assert.equal((await api('GET', `/api/addresses/${c2.addressId}/v2-suggestions`, { token: c2.token })).data.error.code, 'ADDRESS_MODEL_DISABLED');
});
