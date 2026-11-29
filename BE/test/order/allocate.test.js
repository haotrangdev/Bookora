import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateDiscounts } from '../../src/modules/order/allocate.js';

test('chia lẻ: tổng luôn khớp đúng đồng, dòng cuối nhận phần dư', () => {
  assert.deepEqual(allocate(100, [100, 100, 100]), [33, 33, 34]);
  assert.deepEqual(allocate(10, [30, 30, 30]), [3, 3, 4]);
  assert.deepEqual(allocate(0, [5, 5]), [0, 0]);
  assert.deepEqual(allocate(7, [7]), [7]);
  assert.deepEqual(allocate(5, [0, 10]), [0, 5]);
});

test('không dòng nào nhận quá giá trị dòng, kể cả khi giảm gần hết đơn', () => {
  assert.deepEqual(allocate(2, [1, 1, 1]), [0, 1, 1]);
  assert.deepEqual(allocate(3, [1, 1, 1]), [1, 1, 1]);
  assert.deepEqual(allocate(1, [0, 1, 0]), [0, 1, 0]);
});

test('ngẫu nhiên: tổng khớp, trong [0, trọng số]', () => {
  for (let n = 0; n < 500; n++) {
    const w = Array.from({ length: 1 + (n % 6) }, () => Math.floor(Math.random() * 500_000));
    const sum = w.reduce((a, b) => a + b, 0);
    const total = Math.floor(Math.random() * (sum + 1));
    const r = allocate(total, w);
    assert.equal(
      r.reduce((a, b) => a + b, 0),
      total,
    );
    r.forEach((v, i) => assert.ok(v >= 0 && v <= w[i]));
  }
});

test('đầu vào sai bị từ chối', () => {
  assert.throws(() => allocate(11, [5, 5]), RangeError);
  assert.throws(() => allocate(1.5, [5, 5]), RangeError);
  assert.throws(() => allocate(-1, [5, 5]), RangeError);
});

test('allocateDiscounts: mã chỉ chia cho dòng đủ điều kiện, combo/điểm chia theo phần còn lại', async () => {
  const lines = [
    { editionId: 'A', lineTotal: 100_000 },
    { editionId: 'B', lineTotal: 100_000 },
  ];
  assert.deepEqual(allocateDiscounts(lines, { codeAmount: 50_000, eligibleEditionIds: ['A'] }), [50_000, 0]);
  const s = allocateDiscounts(lines, { codeAmount: 50_000, eligibleEditionIds: ['A'], otherAmount: 30_000 });
  assert.equal(s[0] + s[1], 80_000);
  assert.deepEqual(s, [60_000, 20_000]);
  assert.deepEqual(allocateDiscounts(lines, { codeAmount: 50_000, eligibleEditionIds: ['A', 'B'], otherAmount: 11 }), allocate(50_011, [100_000, 100_000]));
  assert.deepEqual(allocateDiscounts(lines, { codeAmount: 51, otherAmount: 0 }), allocate(51, [100_000, 100_000]));
  const withGift = [...lines, { editionId: 'G', lineTotal: 0 }];
  assert.deepEqual(allocateDiscounts(withGift, { codeAmount: 50_000, eligibleEditionIds: ['A'] }), [50_000, 0, 0]);
});

test('allocateDiscounts ngẫu nhiên: tổng khớp, không dòng nào quá giá trị dòng, dòng không đủ điều kiện không nhận phần của mã', async () => {
  for (let n = 0; n < 500; n++) {
    const lines = Array.from({ length: 2 + (n % 5) }, (_, i) => ({ editionId: `E${i}`, lineTotal: 1000 + Math.floor(Math.random() * 400_000) }));
    const eligible = lines.filter(() => Math.random() < 0.5).map((l) => l.editionId);
    const eligSum = lines.filter((l) => eligible.includes(l.editionId)).reduce((s, l) => s + l.lineTotal, 0);
    const codeAmount = Math.floor(Math.random() * (eligSum + 1));
    const left = lines.reduce((s, l) => s + l.lineTotal, 0) - codeAmount;
    const otherAmount = Math.floor(Math.random() * (left + 1));
    const r = allocateDiscounts(lines, { codeAmount, eligibleEditionIds: eligible, otherAmount });
    assert.equal(
      r.reduce((a, b) => a + b, 0),
      codeAmount + otherAmount,
    );
    r.forEach((v, i) => assert.ok(v >= 0 && v <= lines[i].lineTotal));
  }
});
