import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidIsbn10, isbn10To13, isbn13To10, normalizeIsbn, isbnQuery, isValidIsbn13 } from '../../src/utils/text.js';

const PAIRS = [
  ['0306406152', '9780306406157'],
  ['080442957X', '9780804429573'],
];

test('isValidIsbn10: đúng số kiểm tra (kể cả X), sai số kiểm tra, sai định dạng', () => {
  for (const [a] of PAIRS) assert.equal(isValidIsbn10(a), true);
  for (const bad of ['0306406153', '080442957Y', '08044295X7', '030640615', '03064061520', '', 'abcdefghij']) assert.equal(isValidIsbn10(bad), false, bad);
});

test('isbn10To13 / isbn13To10: đổi qua lại, ISBN-13 đầu 979 không có ISBN-10', () => {
  for (const [a, b] of PAIRS) {
    assert.equal(isbn10To13(a), b);
    assert.equal(isValidIsbn13(isbn10To13(a)), true);
    assert.equal(isbn13To10(b), a);
  }
  assert.equal(isbn10To13('0306406153'), null);
  assert.equal(isValidIsbn13('9791032305690'), true);
  assert.equal(isbn13To10('9791032305690'), null);
  assert.equal(isbn13To10('9780306406158'), null);
});

test('normalizeIsbn: bỏ gạch/khoảng trắng, đổi ISBN-10 hợp lệ (x thường cũng được) sang ISBN-13, giữ nguyên chuỗi không hợp lệ', () => {
  assert.equal(normalizeIsbn('0-306-40615-2'), '9780306406157');
  assert.equal(normalizeIsbn(' 0-8044-2957-x '), '9780804429573');
  assert.equal(normalizeIsbn('978-0-306-40615-7'), '9780306406157');
  assert.equal(normalizeIsbn('0306406153'), '0306406153');
  assert.equal(normalizeIsbn('978030'), '978030');
});

test('isbnQuery: chỉ nhận từ khóa giống ISBN; gõ đủ ISBN-10 hợp lệ thì kèm as13, gõ dở chỉ LIKE', () => {
  assert.deepEqual(isbnQuery('0-306-40615-2'), { like: '0306406152', as13: '9780306406157' });
  assert.deepEqual(isbnQuery('978030'), { like: '978030', as13: null });
  assert.equal(isbnQuery('dế mèn'), null);
  assert.equal(isbnQuery('abc'), null);
  assert.equal(isbnQuery('----'), null);
});
