import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupDiscount } from '../../src/modules/customergroup/group.pricing.js';

test('giá nhóm = niêm yết giảm N%, không bao giờ cao hơn giá đang bán', () => {
  const lines = [
    { unitPrice: 100000, listPrice: 100000, quantity: 2 },
    { unitPrice: 60000, listPrice: 100000, quantity: 1 },
    { unitPrice: 90000, listPrice: 100000, quantity: 1 },
  ];
  assert.equal(groupDiscount(lines, 20), 20000 * 2 + 0 + 10000);
  assert.equal(groupDiscount(lines, 0), 0);
  assert.equal(groupDiscount([{ unitPrice: 33333, listPrice: 33333, quantity: 3 }], 15), (33333 - 28333) * 3);
});
