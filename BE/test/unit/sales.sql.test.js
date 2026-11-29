import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soldSql, soldByEdition } from '../../src/modules/catalog/sales.sql.js';

const count = (s, ch) => s.split(ch).length - 1;

test('soldSql: số tham số khớp với số nguồn (báo cáo admin phải truyền đủ)', () => {
  assert.equal(count(soldSql('?', '?'), '?'), 8);
  assert.equal(count(soldByEdition(30), '?'), 0);
});

test('soldSql: tính đơn online + POS, trừ hàng trả, bỏ quà tặng, đơn chưa hoàn tất', () => {
  const sql = soldSql('?', '?');
  for (const part of ['OrderItem', 'PosSaleItem', 'PosSaleReturnItem', 'ReturnItem']) assert.match(sql, new RegExp(part));
  assert.equal(count(sql, 'giftRuleId IS NULL'), 2);
  assert.match(sql, /orderStatus = 'COMPLETED'/);
  assert.match(sql, /rr\.status = 'COMPLETED'/);
  assert.match(sql, /GREATEST\(SUM\(qty\), 0\)/);
});

test('soldByEdition: số ngày được ép về số, không chèn được SQL', () => {
  assert.match(soldByEdition(30), /INTERVAL 30 DAY/);
  assert.match(soldByEdition('7; DROP TABLE x'), /INTERVAL NaN DAY/);
});

test('soldByEdition: cửa sổ 90/365 đọc bảng tổng hợp, các cửa sổ khác tính trực tiếp', () => {
  assert.match(soldByEdition(90), /EditionSold/);
  assert.match(soldByEdition(365), /sold365/);
  assert.doesNotMatch(soldByEdition(30), /EditionSold/);
  assert.doesNotMatch(soldByEdition(7), /EditionSold/);
});
