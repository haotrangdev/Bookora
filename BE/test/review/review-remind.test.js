import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, ctx, placeOrder, query, uuid } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { remindReviews } from '../../src/modules/review/index.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

async function param(key, value) {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [String(value), key]);
  invalidateParams();
}
const mail = (orderId) => query('SELECT * FROM EmailOutbox WHERE dedupeKey = ?', [`review-remind:${orderId}`]);
async function delivered(daysAgo) {
  const { c, order } = await placeOrder('COD');
  await query(`UPDATE Orders SET orderStatus = 'COMPLETED', deliveredAt = NOW() - INTERVAL ? DAY WHERE orderId = ?`, [daysAgo, order.orderId]);
  return { c, order };
}

test('nhắc đánh giá: đúng một lần cho đơn đã giao đủ N ngày; đơn mới giao hoặc quá hạn đánh giá thì không nhắc', async () => {
  const old = await delivered(4);
  const fresh = await delivered(1);
  const expired = await delivered(95);
  await remindReviews();
  const [m] = await mail(old.order.orderId);
  assert.equal(m.toEmail, old.c.email);
  assert.match(m.body, /Sách thanh toán/);
  assert.equal((await mail(fresh.order.orderId)).length, 0);
  assert.equal((await mail(expired.order.orderId)).length, 0);
  await remindReviews();
  assert.equal((await mail(old.order.orderId)).length, 1);
});

test('nhắc đánh giá: bỏ qua đơn đã đánh giá hết, đơn có đổi trả; REVIEW_REMIND_DAYS = 0 là tắt', async () => {
  const done = await delivered(4);
  await query(`INSERT INTO Review (reviewId, editionId, workId, customerId, orderId, rating) SELECT ?, ?, workId, ?, ?, 5 FROM Edition WHERE editionId = ?`, [
    uuid(),
    ctx.edition,
    done.c.customerId,
    done.order.orderId,
    ctx.edition,
  ]);
  const ret = await delivered(4);
  await query(`INSERT INTO ReturnRequest (returnId, orderId, customerId, reason, status) VALUES (?,?,?, 'DEFECT','PENDING')`, [
    uuid(),
    ret.order.orderId,
    ret.c.customerId,
  ]);
  const off = await delivered(4);
  try {
    await param('REVIEW_REMIND_DAYS', 0);
    assert.deepEqual(await remindReviews(), { sent: 0 });
    assert.equal((await mail(off.order.orderId)).length, 0);
  } finally {
    await param('REVIEW_REMIND_DAYS', 3);
  }
  await remindReviews();
  assert.equal((await mail(done.order.orderId)).length, 0);
  assert.equal((await mail(ret.order.orderId)).length, 0);
  assert.equal((await mail(off.order.orderId)).length, 1);
});
