import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, api, ctx, geo, newCustomer, query } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { isUrbanProvince, pickFreeShipThreshold } from '../../src/modules/order/quote.service.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

test('isUrbanProvince: nhận TP.HCM và Hà Nội theo tên GHN, không phân biệt dấu hay cách viết', () => {
  for (const n of ['Hồ Chí Minh', 'Thành phố Hồ Chí Minh', 'TP. Hồ Chí Minh', 'ho chi minh', 'Hà Nội', 'HÀ NỘI']) assert.equal(isUrbanProvince(n), true, n);
  for (const n of ['Đà Nẵng', 'Tỉnh Test', '', null, undefined]) assert.equal(isUrbanProvince(n), false, String(n));
});

test('pickFreeShipThreshold: nội thành dùng ngưỡng riêng', () => {
  const g = 300_000;
  assert.equal(pickFreeShipThreshold({ general: g, urban: 0, province: 'Hà Nội' }), g);
  assert.equal(pickFreeShipThreshold({ general: g, urban: 140_000, province: 'Hà Nội' }), 140_000);
  assert.equal(pickFreeShipThreshold({ general: g, urban: 140_000, province: 'Đà Nẵng' }), g);
});

async function quoteFor(qtyBooks) {
  const c = await newCustomer('rg');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: qtyBooks } });
  return (await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } })).data;
}

test('báo giá: ngưỡng nội thành áp dụng cho địa chỉ ở TP.HCM, tắt (0) thì quay về ngưỡng chung', async () => {
  const setUrban = async (v) => {
    await query(`UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'FREE_SHIPPING_THRESHOLD_URBAN'`, [String(v)]);
    invalidateParams();
  };
  try {
    await query('UPDATE GhnProvince SET name = ? WHERE provinceId = ?', ['Thành phố Hồ Chí Minh', geo.provinceId]);

    await setUrban(0);
    let q = await quoteFor(2);
    assert.equal(q.freeShippingThreshold, 300_000);
    assert.equal(q.shippingFee, 25_000);

    await setUrban(150_000);
    q = await quoteFor(2);
    assert.equal(q.freeShippingThreshold, 150_000);
    assert.equal(q.shippingFee, 0);
    assert.equal(q.freeShipping, true);

    q = await quoteFor(1);
    assert.equal(q.shippingFee, 25_000);

    await query('UPDATE GhnProvince SET name = ? WHERE provinceId = ?', ['Tỉnh Test', geo.provinceId]);
    q = await quoteFor(2);
    assert.equal(q.freeShippingThreshold, 300_000);
    assert.equal(q.shippingFee, 25_000);
  } finally {
    await query('UPDATE GhnProvince SET name = ? WHERE provinceId = ?', ['Tỉnh Test', geo.provinceId]);
    await setUrban(0);
  }
});
