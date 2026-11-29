import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.MEMO_FORCE = '1';
const { memo, memoClear } = await import('../../src/lib/memo.js');

test('memo: gọi một lần trong TTL, gộp request đồng thời, không cache lỗi', async () => {
  memoClear();
  let calls = 0;
  const slow = async () => (calls++, await new Promise((r) => setTimeout(r, 10)), 'v');
  const [a, b] = await Promise.all([memo('k', 1000, slow), memo('k', 1000, slow)]);
  assert.deepEqual([a, b, calls], ['v', 'v', 1]);
  await memo('k', 1000, slow);
  assert.equal(calls, 1);

  let fails = 0;
  const bad = async () => {
    fails++;
    throw new Error('x');
  };
  await assert.rejects(memo('bad', 1000, bad));
  await assert.rejects(memo('bad', 1000, bad));
  assert.equal(fails, 2);
});

test('memo: khóa nhiều biến thể (wide) không đẩy khóa ổn định ra khỏi cache', async () => {
  memoClear();
  let calls = 0;
  const stable = async () => (calls++, 'ổn định');
  await memo('hot', 60000, stable);
  for (let i = 0; i < 3000; i++) await memo(`variant:${i}`, 60000, async () => i, { wide: true });
  await memo('hot', 60000, stable);
  assert.equal(calls, 1);
  memoClear();
  await memo('hot', 60000, stable);
  assert.equal(calls, 2);
});
