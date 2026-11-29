import { query } from '../../db.js';
import { config } from '../../config.js';
import { ghnCall } from '../../lib/ghn.js';
import { getInt, isOn } from '../../lib/params.js';
import { allocateDiscounts } from './allocate.js';
import { memo } from '../../lib/memo.js';
import { MINUTE_MS } from '../../utils/date.js';
import { AppError, conflict, unprocessable } from '../../utils/errors.js';
import { getCart } from '../cart/index.js';
import { getAddress, addressSnapshot } from '../address/index.js';
import { buildPackage, loadPackageLines } from '../shipment/index.js';
import { resolveLocation } from '../geo/index.js';
import { evaluateCodeForLines } from '../discount/index.js';
import { applyBundles, loadLiveBundles } from '../bundle/index.js';
import { pickGifts, loadLiveGifts } from '../gift/index.js';
import { groupDiscount, customerGroupOf } from '../customergroup/index.js';
import { vnd } from '../../utils/format.js';
import { removeAccents } from '../../utils/text.js';
import { PAYMENT_METHOD, FULFILLMENT } from '../../constants.js';

const GHN_MAX_INSURANCE = 5_000_000;
const ghnFee = (path, body, pkg, insuranceValue, field) =>
  memo(
    `ghnfee:${JSON.stringify([path, config.ghn.shopId, body, pkg, insuranceValue, field])}`,
    MINUTE_MS,
    async () => {
      const data = await ghnCall(path, {
        headers: { ShopId: String(config.ghn.shopId) },
        body: { service_type_id: config.ghn.serviceTypeId, ...body, ...pkg, insurance_value: Math.min(insuranceValue, GHN_MAX_INSURANCE) },
      });
      const fee = Number(data?.[field] ?? (field === 'total_fee' ? data?.total : undefined));
      if (!Number.isFinite(fee) || fee < 0) throw new AppError(502, 'GHN_ERROR', 'GHN không trả về phí vận chuyển hợp lệ');
      return Math.round(fee);
    },
    { wide: true },
  );

async function getGhnFeeV2(address, pkg, insuranceValue) {
  const [r] = await query(
    'SELECT p.name AS province, w.name AS ward FROM GhnWardV2 w JOIN GhnProvinceV2 p ON p.provinceId = w.provinceId WHERE w.wardId = ? AND w.provinceId = ?',
    [Number(address.ghnWardCode), address.ghnProvinceId],
  );
  if (!r) throw unprocessable('Địa chỉ không nằm trong vùng GHN giao hàng', 'ADDRESS_NOT_IN_GHN');
  return ghnFee(
    '/v2/shipping-order/preview',
    {
      payment_type_id: 1,
      required_note: 'KHONGCHOXEMHANG',
      to_name: address.receiverName || 'Khách hàng',
      to_phone: address.phone || '0900000000',
      to_address: [address.detail, r.ward, r.province].filter(Boolean).join(', '),
      to_ward_name: r.ward,
      to_province_name: r.province,
      is_new_to_address: true,
      cod_amount: 0,
    },
    pkg,
    insuranceValue,
    'total_fee',
  );
}

async function getGhnFee(address, pkg, insuranceValue, from) {
  if (!config.ghn.shopId) throw new AppError(503, 'GHN_NOT_CONFIGURED', 'Chưa cấu hình GHN_SHOP_ID');
  if (address.ghnDistrictId == null) return getGhnFeeV2(address, pkg, insuranceValue);
  const origin = from
    ? { from_district_id: from.ghnDistrictId, from_ward_code: from.ghnWardCode }
    : config.ghn.fromDistrictId
      ? { from_district_id: config.ghn.fromDistrictId }
      : {};
  return ghnFee(
    '/v2/shipping-order/fee',
    { ...origin, to_district_id: address.ghnDistrictId, to_ward_code: address.ghnWardCode },
    pkg,
    insuranceValue,
    'total',
  );
}

async function codBlockedFor(customerId, conn) {
  if (await isOn('RISK_BLOCK_COD')) {
    const [c] = await query('SELECT riskFlag FROM Customer WHERE customerId = ?', [customerId], conn);
    if (c?.riskFlag) return true;
  }
  const limit = await getInt('COD_DISABLE_RETURNED_COUNT');
  const days = await getInt('COD_DISABLE_WINDOW_DAYS');
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM Orders
      WHERE customerId = ? AND paymentMethod = 'COD' AND orderStatus = 'RETURNED_TO_WAREHOUSE'
        AND NOT EXISTS (SELECT 1 FROM ReturnRequest r WHERE r.orderId = Orders.orderId)
        AND COALESCE(completedAt, createdAt) >= NOW() - INTERVAL ? DAY`,
    [customerId, days],
    conn,
  );
  return n >= limit;
}

async function assertAboveCost(lines, { codeAmount, eligibleEditionIds, otherAmount }) {
  if (codeAmount + otherAmount <= 0 || !(await isOn('CHECKOUT_BLOCK_BELOW_COST'))) return;
  const shares = allocateDiscounts(lines, { codeAmount, eligibleEditionIds, otherAmount });
  const costs = new Map(
    (await query('SELECT editionId, costPrice FROM Edition WHERE editionId IN (?)', [lines.map((l) => l.editionId)])).map((r) => [
      r.editionId,
      Number(r.costPrice),
    ]),
  );
  const bad = lines.filter((l, i) => shares[i] > 0 && costs.get(l.editionId) > 0 && l.lineTotal - shares[i] < costs.get(l.editionId) * l.quantity);
  if (bad.length)
    throw unprocessable(
      'Tổng ưu đãi (mã giảm giá, combo, điểm) làm giá bán thấp hơn giá vốn, vui lòng bỏ bớt ưu đãi',
      'DISCOUNT_BELOW_COST',
      bad.map((l) => ({ editionId: l.editionId, title: l.title })),
    );
}

export const applyFreeShipping = (afterDiscount, ghnFee, threshold) => (afterDiscount >= threshold ? 0 : ghnFee);

const URBAN_PROVINCE_KEYS = ['ho chi minh', 'ha noi'];
export const isUrbanProvince = (name) => {
  const n = removeAccents(String(name ?? '')).toLowerCase();
  return URBAN_PROVINCE_KEYS.some((k) => n.includes(k));
};

export const pickFreeShipThreshold = ({ general, urban, province }) => (urban > 0 && isUrbanProvince(province) ? urban : general);

function assertCartPurchasable(cart) {
  if (!cart.items.length) throw unprocessable('Không có sản phẩm nào trong nhóm đã chọn', 'CART_EMPTY');
  const bad = cart.items.filter((i) => !i.purchasable);
  if (bad.length) {
    throw conflict(
      'Giỏ hàng có sản phẩm không thể đặt, vui lòng cập nhật giỏ hàng',
      'CART_NOT_PURCHASABLE',
      bad.map((i) => ({ editionId: i.editionId, title: i.title, issues: i.issues })),
    );
  }
}

async function loadDeliveryAddress(customerId, addressId) {
  if (!addressId) throw unprocessable('Cần chọn địa chỉ nhận hàng', 'ADDRESS_REQUIRED');
  const address = await getAddress(customerId, addressId);
  if (address.needsConfirm) throw unprocessable('Địa chỉ cần được xác nhận lại do GHN thay đổi địa giới', 'ADDRESS_NEEDS_CONFIRM');
  const loc = await resolveLocation(undefined, address);
  return { address, loc };
}

async function evaluateDiscount(customerId, discountCode, lines, phone) {
  if (!discountCode) return null;
  const r = await evaluateCodeForLines(
    customerId,
    discountCode,
    lines.map(({ editionId, quantity, unitPrice, listPrice }) => ({ editionId, quantity, unitPrice, listPrice })),
    undefined,
    { phone },
  );
  return { discountCodeId: r.discountCodeId, code: r.code, amount: r.amount, eligibleEditionIds: r.eligibleEditionIds };
}

async function evaluateShipCode(customerId, shipCode, lines, shippingFee, phone) {
  if (!shipCode) return null;
  const r = await evaluateCodeForLines(
    customerId,
    shipCode,
    lines.map(({ editionId, quantity, unitPrice, listPrice }) => ({ editionId, quantity, unitPrice, listPrice })),
    undefined,
    { kind: 'SHIP', shippingFee, phone },
  );
  return { discountCodeId: r.discountCodeId, code: r.code, amount: r.amount };
}

const gatewayMethod = (method, configured) => ({
  method,
  available: Boolean(configured),
  ...(configured ? {} : { code: 'GATEWAY_UNAVAILABLE', reason: 'Cổng thanh toán tạm ngưng' }),
});

async function guestCodBlocked(customerId) {
  const after = await getInt('GUEST_COD_BLOCK_AFTER');
  if (!after) return false;
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM Orders o JOIN Customer c ON c.customerId = o.customerId
      WHERE c.phone = (SELECT phone FROM Customer WHERE customerId = ?) AND o.paymentMethod = 'COD' AND o.orderStatus = 'RETURNED_TO_WAREHOUSE'
        AND NOT EXISTS (SELECT 1 FROM ReturnRequest r WHERE r.orderId = o.orderId)`,
    [customerId],
  );
  return n >= after;
}

async function codMethod(customerId, { total, guest, grouped }) {
  const base = await getInt('COD_LIMIT');
  const [guestLimit, groupLimit] = await Promise.all([guest ? getInt('GUEST_COD_MAX_AMOUNT') : 0, grouped ? getInt('GROUP_COD_LIMIT') : 0]);
  const codLimit = guestLimit > 0 ? Math.min(guestLimit, base) : groupLimit > 0 ? groupLimit : base;
  const overLimit = total > codLimit;
  const blocked = (await codBlockedFor(customerId)) || (guest && (await guestCodBlocked(customerId)));
  const reason = overLimit
    ? { code: 'COD_OVER_LIMIT', reason: `Đơn vượt hạn mức thanh toán khi nhận hàng (${vnd(codLimit)})` }
    : blocked
      ? { code: 'COD_DISABLED', reason: 'Thanh toán khi nhận hàng tạm không áp dụng cho tài khoản của bạn' }
      : {};
  return { method: PAYMENT_METHOD.COD, available: !overLimit && !blocked, ...reason };
}

async function paymentMethodsFor(customerId, { total, guest, grouped }) {
  return [await codMethod(customerId, { total, guest, grouped }), gatewayMethod(PAYMENT_METHOD.SEPAY, config.sepay.bank && config.sepay.accountNo)];
}

async function loadQuoteCart(owner, { fulfillment, bundles }) {
  const cart = await getCart(owner, undefined, bundles);
  assertCartPurchasable(cart);
  const lines = cart.items.map(({ editionId, title, quantity, unitPrice, listPrice, lineTotal }) => ({
    editionId,
    title,
    quantity,
    unitPrice,
    listPrice,
    lineTotal,
  }));
  return { lines, pickup: fulfillment === FULFILLMENT.PICKUP };
}

async function resolveDestination(customerId, { pickup, given, addressId }) {
  if (pickup) return { address: null, loc: null };
  if (given) return { address: given, loc: await resolveLocation(undefined, given) };
  return loadDeliveryAddress(customerId, addressId);
}

async function priceLines(customerId, { lines, subtotal, guest, discountCode, phone, bundles }) {
  const discount = await evaluateDiscount(customerId, discountCode, lines, phone);
  const discountAmount = discount?.amount ?? 0;
  const combo = applyBundles(
    lines.map(({ editionId, quantity, unitPrice }) => ({ editionId, quantity, unitPrice })),
    bundles,
  );
  const group = guest ? null : await customerGroupOf(customerId);
  const groupAmount = group ? groupDiscount(lines, group.discountPercent) : 0;
  const comboAmount = Math.min(Math.max(combo.amount, groupAmount), subtotal - discountAmount);
  const afterDiscount = subtotal - discountAmount - comboAmount;
  await assertAboveCost(lines, {
    codeAmount: discountAmount,
    eligibleEditionIds: discount?.eligibleEditionIds,
    otherAmount: comboAmount,
  });
  return { discount, discountAmount, combo, group, groupAmount, comboAmount, afterDiscount };
}

async function priceShipping(customerId, { lines, gifts, subtotal, afterDiscount, address, loc, pickup, shipCode, phone }) {
  const noShipping = pickup;
  const pkg = noShipping ? { weight: 0 } : buildPackage(await loadPackageLines([...lines, ...gifts]), await getInt('DEFAULT_PACKAGING_WEIGHT_GRAM'));
  const ghnFee = noShipping ? 0 : await getGhnFee(address, pkg, subtotal);
  const threshold = pickFreeShipThreshold({
    general: await getInt('FREE_SHIPPING_THRESHOLD'),
    urban: await getInt('FREE_SHIPPING_THRESHOLD_URBAN'),
    province: loc?.province,
  });
  const baseShipping = applyFreeShipping(afterDiscount, ghnFee, threshold);
  const shipDiscount = await evaluateShipCode(customerId, shipCode, lines, baseShipping, phone);
  return { pkg, ghnFee, threshold, baseShipping, shipDiscount, shippingFee: baseShipping - (shipDiscount?.amount ?? 0) };
}

export async function buildQuote(
  customerId,
  { addressId, phone, discountCode, shipCode, fulfillment = FULFILLMENT.SHIP },
  { owner = { customerId }, address: given = null, guest = false } = {},
) {
  const [bundles, liveGifts] = await Promise.all([loadLiveBundles(), loadLiveGifts()]);
  const { lines, pickup } = await loadQuoteCart(owner, { fulfillment, bundles });
  const { address, loc } = await resolveDestination(customerId, { pickup, given, addressId });
  const contactPhone = phone ?? address?.phone;
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const gifts = pickGifts(liveGifts, lines, subtotal).map((g) => ({ ...g, unitPrice: 0, listPrice: 0, lineTotal: 0 }));

  const price = await priceLines(customerId, { lines, subtotal, guest, discountCode, phone: contactPhone, bundles });
  const { discount, discountAmount, combo, group, groupAmount, comboAmount, afterDiscount } = price;
  const ship = await priceShipping(customerId, {
    lines,
    gifts,
    subtotal,
    afterDiscount,
    address,
    loc,
    pickup,
    shipCode,
    phone: contactPhone,
  });
  const { pkg, ghnFee, threshold, baseShipping, shipDiscount, shippingFee } = ship;
  const total = afterDiscount + shippingFee;

  return {
    items: lines,
    gifts,
    subtotal,
    discount: discount && { discountCodeId: discount.discountCodeId, code: discount.code, amount: discount.amount },
    discountAmount,
    comboAmount,
    combos: combo.applied,
    groupDiscount: group && {
      groupCode: group.groupCode,
      name: group.name,
      percent: group.discountPercent,
      amount: groupAmount > combo.amount ? groupAmount : 0,
    },
    ghnFee,
    shippingFee,
    shipDiscount,
    shipDiscountAmount: shipDiscount?.amount ?? 0,
    pickup,
    freeShipping: shippingFee === 0 && ghnFee > 0,
    baseShippingFee: baseShipping,
    freeShippingThreshold: threshold,
    total,
    weightGram: pkg.weight,
    paymentMethods: await paymentMethodsFor(customerId, { total, guest, grouped: Boolean(group) }),
    address: address && {
      ...addressSnapshot(address),
      addressId: address.addressId ?? null,
      phone: contactPhone,
      province: loc.province,
      district: loc.district,
      ward: loc.ward,
    },
  };
}
