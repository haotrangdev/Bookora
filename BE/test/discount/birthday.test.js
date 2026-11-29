import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, ctx, newCustomer, query, uuid } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { issueBirthdayCodes, evaluateCodeForLines } from '../../src/modules/discount/index.js';
import { isoDateVN } from '../../src/utils/date.js';

before(setup);
after(teardown);

const param = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [String(v), k]);
  invalidateParams();
};
const born = async (c, consent) => {
  await query('UPDATE Customer SET dateOfBirth = ? WHERE customerId = ?', [`1990-${isoDateVN().slice(5)}`, c.customerId]);
  if (consent !== undefined)
    await query(
      `INSERT INTO ConsentLog (consentId, accountId, purpose, granted, source) SELECT ?, accountId, 'MARKETING_EMAIL', ?, 'PROFILE' FROM Customer WHERE customerId = ?`,
      [uuid(), consent, c.customerId],
    );
};
const codes = (c) => query(`SELECT * FROM DiscountCode WHERE customerId = ? AND code LIKE 'BD%'`, [c.customerId]);
const lines = [{ editionId: ctx.edition, quantity: 1, unitPrice: 100000, listPrice: 100000 }];

test('mã sinh nhật: chỉ khách đã đồng ý nhận quảng cáo, một lần mỗi năm, riêng cho từng khách', async () => {
  const yes = await newCustomer('bd');
  const no = await newCustomer('bd');
  const other = await newCustomer('bd');
  await born(yes, 1);
  await born(no);
  await param('BIRTHDAY_ENABLED', 0);
  await issueBirthdayCodes();
  assert.equal((await codes(yes)).length, 0);

  await param('BIRTHDAY_ENABLED', 1);
  await issueBirthdayCodes();
  const [c] = await codes(yes);
  assert.ok(c);
  assert.equal(Number(c.value), 10);
  assert.equal(c.totalUsageLimit, 1);
  assert.equal((await codes(no)).length, 0);
  await issueBirthdayCodes();
  assert.equal((await codes(yes)).length, 1);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM EmailOutbox WHERE dedupeKey LIKE ?', [`birthday:${yes.customerId}:%`]);
  assert.equal(n, 1);

  await assert.rejects(evaluateCodeForLines(other.customerId, c.code, lines), (e) => e.code === 'CODE_NOT_FOUND');
  const ok = await evaluateCodeForLines(yes.customerId, c.code, lines);
  assert.equal(ok.amount, 10000);
  await param('BIRTHDAY_ENABLED', 0);
});
