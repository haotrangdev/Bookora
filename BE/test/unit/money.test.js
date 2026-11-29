import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateDiscounts } from '../../src/modules/order/allocate.js';
import { lineRefund, partialRefundAmount, shippingRefund, shipBackReimbursement } from '../../src/modules/returns/returns.amount.js';
import { applyBundles } from '../../src/modules/bundle/bundle.pricing.js';
import { pickGifts } from '../../src/modules/gift/gift.pricing.js';
import { groupDiscount } from '../../src/modules/customergroup/group.pricing.js';
import { weightedAverageCost, landedUnitCosts, costAfterAdjustment, computeStockLevels, forecastReorder } from '../../src/modules/inventory/costing.js';

const sum = (a) => a.reduce((x, y) => x + y, 0);

test('allocate: tổng đúng, không âm, không vượt trọng số', () => {
  for (const [total, w] of [
    [100, [100, 100, 100]],
    [7, [3, 3, 3]],
    [0, [5, 5]],
    [10, [10]],
    [99999, [33333, 33333, 33333]],
    [5, [0, 5, 0]],
  ]) {
    const out = allocate(total, w);
    assert.equal(sum(out), total);
    out.forEach((v, i) => assert.ok(v >= 0 && v <= w[i]));
  }
  assert.throws(() => allocate(11, [5, 5]), RangeError);
  assert.throws(() => allocate(1.5, [5, 5]), RangeError);
});

test('allocateDiscounts: mã chỉ chia cho dòng đủ điều kiện, tổng khớp', () => {
  const lines = [
    { editionId: 'a', lineTotal: 100000 },
    { editionId: 'b', lineTotal: 50000 },
  ];
  const out = allocateDiscounts(lines, { codeAmount: 20000, eligibleEditionIds: ['a'], otherAmount: 15000 });
  assert.equal(sum(out), 35000);
  assert.ok(out[0] >= 20000);
  assert.ok(out.every((v, i) => v <= lines[i].lineTotal));
  assert.equal(sum(allocateDiscounts(lines, { codeAmount: 30000, otherAmount: 1 })), 30001);
});

test('hoàn tiền một phần: trừ giảm giá phân bổ theo tỷ lệ, không hoàn dư', () => {
  const line = { unitPrice: 100000, quantity: 1, orderQty: 3, discountAllocated: 10000 };
  assert.equal(lineRefund(line), 100000 - 3333);
  const all = [{ unitPrice: 100000, quantity: 3, orderQty: 3, discountAllocated: 10000 }];
  assert.equal(partialRefundAmount(all), 290000);
  const parts = [1, 1, 1].map((q) => lineRefund({ unitPrice: 100000, quantity: q, orderQty: 3, discountAllocated: 10000 }));
  assert.ok(sum(parts) >= 290000 && sum(parts) <= 290002);
});

test('phí ship hoàn theo tỷ lệ; trả hết thì hoàn đủ', () => {
  assert.equal(shippingRefund({ shippingFee: 30000, returnedQty: 1, totalQty: 3 }), 10000);
  assert.equal(shippingRefund({ shippingFee: 30000, returnedQty: 3, totalQty: 3 }), 30000);
  assert.equal(shipBackReimbursement(50000, 30000), 30000);
  assert.equal(shipBackReimbursement(-5, 30000), 0);
  assert.equal(shipBackReimbursement(undefined, 30000), 0);
});

test('combo: chọn combo giảm nhiều nhất, mỗi cuốn chỉ dùng một lần', () => {
  const lines = [
    { editionId: 'a', quantity: 2, unitPrice: 100000 },
    { editionId: 'b', quantity: 1, unitPrice: 80000 },
  ];
  const bundles = [
    {
      bundleId: 'x',
      name: 'A+B',
      bundlePrice: 150000,
      items: [
        { editionId: 'a', quantity: 1 },
        { editionId: 'b', quantity: 1 },
      ],
    },
    { bundleId: 'y', name: 'A', bundlePrice: 90000, items: [{ editionId: 'a', quantity: 1 }] },
  ];
  const r = applyBundles(lines, bundles);
  assert.deepEqual(
    r.applied.map((a) => [a.bundleId, a.sets, a.amount]),
    [
      ['x', 1, 30000],
      ['y', 1, 10000],
    ],
  );
  assert.equal(r.amount, 40000);
  assert.equal(applyBundles(lines, [{ bundleId: 'z', name: 'đắt', bundlePrice: 999999, items: [{ editionId: 'a', quantity: 1 }] }]).amount, 0);
  assert.equal(applyBundles(lines, [{ bundleId: 'z', name: 'thiếu', bundlePrice: 1, items: [{ editionId: 'c', quantity: 1 }] }]).amount, 0);
});

test('quà tặng: đủ điều kiện mới tặng, không tặng lại sách đã có trong giỏ', () => {
  const rules = [
    { giftRuleId: 'r1', giftEditionId: 'g1', title: 'G1', giftQty: 1, minSubtotal: 200000, triggerEditionId: null, triggerQty: 0 },
    { giftRuleId: 'r2', giftEditionId: 'g2', title: 'G2', giftQty: 1, minSubtotal: 0, triggerEditionId: 'a', triggerQty: 2 },
  ];
  assert.deepEqual(pickGifts(rules, [{ editionId: 'a', quantity: 1 }], 100000), []);
  assert.deepEqual(
    pickGifts(rules, [{ editionId: 'a', quantity: 2 }], 250000)
      .map((g) => g.editionId)
      .sort(),
    ['g1', 'g2'],
  );
  assert.deepEqual(
    pickGifts(rules, [{ editionId: 'g1', quantity: 1 }], 250000).map((g) => g.editionId),
    [],
  );
});

test('giảm giá nhóm khách: chỉ giảm phần giá đang bán cao hơn giá nhóm', () => {
  const lines = [
    { unitPrice: 100000, listPrice: 100000, quantity: 2 },
    { unitPrice: 70000, listPrice: 100000, quantity: 1 },
  ];
  assert.equal(groupDiscount(lines, 10), 10000 * 2 + 0);
  assert.equal(groupDiscount(lines, 0), 0);
});

test('giá vốn bình quân gia quyền', () => {
  assert.equal(weightedAverageCost({ onHand: 0, currentCost: 0, qty: 10, unitCost: 50000 }), 50000);
  assert.equal(weightedAverageCost({ onHand: 10, currentCost: 40000, qty: 10, unitCost: 60000 }), 50000);
  assert.equal(weightedAverageCost({ onHand: 10, currentCost: 0, qty: 5, unitCost: 30000 }), 30000);
  assert.throws(() => weightedAverageCost({ onHand: 1, currentCost: 1, qty: 0, unitCost: 1 }));
});

test('chi phí nhập phân bổ: tổng chi phí thêm khớp từng đồng', () => {
  const lines = [
    { quantity: 3, unitCost: 10000 },
    { quantity: 7, unitCost: 20000 },
  ];
  const landed = landedUnitCosts(10001, lines);
  const extra = landed.reduce((s, c, i) => s + (c - lines[i].unitCost) * lines[i].quantity, 0);
  assert.ok(Math.abs(extra - 10001) <= 0.05 * lines.length, `extra=${extra}`);
  assert.deepEqual(landedUnitCosts(0, lines), [10000, 20000]);
});

test('điều chỉnh giá nhập chỉ ảnh hưởng phần còn tồn', () => {
  assert.equal(costAfterAdjustment({ onHand: 0, currentCost: 50000, oldUnitCost: 1, newUnitCost: 9, lotQty: 10 }), 50000);
  assert.equal(costAfterAdjustment({ onHand: 10, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 60000, lotQty: 10 }), 60000);
  assert.equal(costAfterAdjustment({ onHand: 20, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 60000, lotQty: 10 }), 55000);
  assert.equal(costAfterAdjustment({ onHand: 5, currentCost: 1000, oldUnitCost: 5000, newUnitCost: 0, lotQty: 5 }), 0);
});

test('tồn tối thiểu và dự báo đặt hàng', () => {
  const lv = computeStockLevels({ sold: 30, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30 });
  assert.equal(lv.minStockLevel, 9);
  assert.equal(lv.reorderQty, 30);
  assert.equal(computeStockLevels({ sold: 0, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30, floor: 3 }).minStockLevel, 3);
  assert.equal(computeStockLevels({ sold: 300, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30, cap: 20 }).minStockLevel, 20);
  assert.equal(forecastReorder({ sold: 0, days: 30, qtyAvailable: 0, leadTimeDays: 7, safetyStock: 2, horizonDays: 30 }).urgency, 'OK');
  assert.equal(forecastReorder({ sold: 30, days: 30, qtyAvailable: 3, leadTimeDays: 7, safetyStock: 2, horizonDays: 30 }).urgency, 'CRITICAL');
});
