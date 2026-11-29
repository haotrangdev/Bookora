import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickGifts } from '../../src/modules/gift/gift.pricing.js';

const rule = (o) => ({ giftRuleId: 'r', title: 'Quà', giftEditionId: 'g', giftQty: 1, triggerEditionId: null, triggerQty: 1, minSubtotal: 0, ...o });
const lines = [{ editionId: 'a', quantity: 2 }];

test('theo giá trị đơn', () => {
  assert.equal(pickGifts([rule({ minSubtotal: 200000 })], lines, 199999).length, 0);
  assert.deepEqual(
    pickGifts([rule({ minSubtotal: 200000 })], lines, 200000).map((g) => g.editionId),
    ['g'],
  );
});

test('theo sách điều kiện và số lượng', () => {
  assert.equal(pickGifts([rule({ triggerEditionId: 'a', triggerQty: 3 })], lines, 1e6).length, 0);
  assert.equal(pickGifts([rule({ triggerEditionId: 'a', triggerQty: 2 })], lines, 1).length, 1);
  assert.equal(pickGifts([rule({ triggerEditionId: 'b' })], lines, 1e6).length, 0);
});

test('đủ cả hai điều kiện; bỏ quà đã có trong giỏ; một quà một lần', () => {
  assert.equal(pickGifts([rule({ triggerEditionId: 'a', minSubtotal: 500 })], lines, 400).length, 0);
  assert.equal(pickGifts([rule({ minSubtotal: 1 })], [{ editionId: 'g', quantity: 1 }], 10).length, 0);
  const two = pickGifts([rule({ giftRuleId: 'x', minSubtotal: 1 }), rule({ giftRuleId: 'y', minSubtotal: 100 })], lines, 500);
  assert.deepEqual(
    two.map((g) => g.giftRuleId),
    ['y'],
  );
});
