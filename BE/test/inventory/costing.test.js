import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landedUnitCosts, weightedAverageCost, costAfterAdjustment, computeStockLevels, round2 } from '../../src/modules/inventory/costing.js';
import { toCents } from '../../src/utils/format.js';

test('giá vốn bình quân gia quyền', () => {
  assert.equal(weightedAverageCost({ onHand: 0, currentCost: 0, qty: 10, unitCost: 50000 }), 50000);
  assert.equal(weightedAverageCost({ onHand: 10, currentCost: 50000, qty: 10, unitCost: 60000 }), 55000);
  assert.equal(weightedAverageCost({ onHand: 5, currentCost: 0, qty: 5, unitCost: 40000 }), 40000);
  assert.equal(weightedAverageCost({ onHand: 3, currentCost: 10000, qty: 1, unitCost: 10001 }), 10000.25);
  assert.throws(() => weightedAverageCost({ onHand: 1, currentCost: 1, qty: 0, unitCost: 1 }));
});

test('điều chỉnh giá nhập chỉ ảnh hưởng phần còn trong kho', () => {
  assert.equal(costAfterAdjustment({ onHand: 10, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 40000, lotQty: 10 }), 40000);
  assert.equal(costAfterAdjustment({ onHand: 4, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 40000, lotQty: 10 }), 40000);
  assert.equal(costAfterAdjustment({ onHand: 20, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 40000, lotQty: 10 }), 45000);
  assert.equal(costAfterAdjustment({ onHand: 0, currentCost: 50000, oldUnitCost: 50000, newUnitCost: 1, lotQty: 10 }), 50000);
  assert.equal(costAfterAdjustment({ onHand: 1, currentCost: 100, oldUnitCost: 1000, newUnitCost: 0, lotQty: 1 }), 0);
});

test('tồn tối thiểu và số lượng đặt lại', () => {
  assert.deepEqual(computeStockLevels({ sold: 30, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30 }), {
    avgDaily: 1,
    minStockLevel: 9,
    reorderQty: 30,
  });
  const r = computeStockLevels({ sold: 3, days: 30, leadTimeDays: 10, safetyStock: 2, horizonDays: 30 });
  assert.equal(r.minStockLevel, 3);
  assert.equal(r.reorderQty, 3);
  assert.deepEqual(computeStockLevels({ sold: 0, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30 }), {
    avgDaily: 0,
    minStockLevel: 0,
    reorderQty: 1,
  });
  assert.equal(computeStockLevels({ sold: 0, days: 30, leadTimeDays: 7, safetyStock: 2, horizonDays: 30, floor: 2 }).minStockLevel, 2);
});

test('tiện ích tiền', () => {
  assert.equal(toCents(12.34), 1234);
  assert.equal(toCents(0.07), 7);
  assert.equal(round2(1.005 + 1e-9), 1.01);
});

test('giá nhập từ % chiết khấu giá bìa', async () => {
  const { costFromDiscount } = await import('../../src/modules/inventory/lines.js');
  assert.equal(costFromDiscount(100_000, 40), 60_000);
  assert.equal(costFromDiscount(95_500, 35), 62_075);
  assert.equal(costFromDiscount(100_000, 0), 100_000);
  assert.ok(Number.isNaN(costFromDiscount(100_000, undefined)));
  assert.ok(Number.isNaN(costFromDiscount(0, 30)));
});

test('chi phí nhập thêm chia theo giá trị dòng, tổng luôn khớp', () => {
  assert.deepEqual(landedUnitCosts(0, [{ quantity: 10, unitCost: 50000 }]), [50000]);
  assert.deepEqual(
    landedUnitCosts(100000, [
      { quantity: 10, unitCost: 50000 },
      { quantity: 10, unitCost: 150000 },
    ]),
    [52500, 157500],
  );
  const lines = [
    { quantity: 3, unitCost: 10001 },
    { quantity: 7, unitCost: 33333 },
    { quantity: 1, unitCost: 99999 },
  ];
  const out = landedUnitCosts(12345, lines);
  const sum = out.reduce((a, c, i) => a + c * lines[i].quantity, 0) - lines.reduce((a, l) => a + l.quantity * l.unitCost, 0);
  assert.ok(Math.abs(sum - 12345) < 0.05);
});
