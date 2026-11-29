import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toE164VN } from '../../src/utils/text.js';

test('toE164VN chuẩn hóa số VN về +84', () => {
  for (const raw of ['0901234567', '090 123 4567', '090.123.4567', '(090) 123-4567', '+84901234567', '84901234567', '+84 901 234 567', ' 0901234567 ']) {
    assert.equal(toE164VN(raw), '+84901234567', raw);
  }
  assert.equal(toE164VN('028 3822 5678'), '+842838225678');
});

test('toE164VN từ chối số sai', () => {
  for (const raw of ['', null, undefined, 'abc', '0901234', '090123456789', '0001234567', '+14155552671', '+8490123456', '12345']) {
    assert.equal(toE164VN(raw), null, String(raw));
  }
});
