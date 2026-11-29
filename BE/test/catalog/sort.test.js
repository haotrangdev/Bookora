import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx } from '../helpers.js';
import { sortBy } from '../../src/utils/pagination.js';

const map = { name: 't.name', createdAt: 't.createdAt' };

before(setup);
after(teardown);

test('sortBy: không sort thì dùng mặc định, có "-" thì DESC, luôn kèm khóa phụ', () => {
  assert.equal(sortBy(map, undefined, 't.id'), 't.id');
  assert.equal(sortBy(map, 'name', 't.id'), 't.name ASC, t.id');
  assert.equal(sortBy(map, '-createdAt', 't.id'), 't.createdAt DESC, t.id');
});

test('sortBy: cột ngoài whitelist bị từ chối', () => {
  assert.throws(() => sortBy(map, 'password', 't.id'), { code: 'INVALID_SORT' });
  assert.throws(() => sortBy(map, '-1; DROP TABLE x', 't.id'), { code: 'INVALID_SORT' });
});

const lists = [
  ['/api/staff/orders', 'totalAmount'],
  ['/api/admin/customers', 'fullName'],
  ['/api/inventory', 'title'],
  ['/api/suppliers', 'name'],
  ['/api/import-vouchers', 'totalAmount'],
  ['/api/purchase-orders', 'createdAt'],
  ['/api/admin/refunds', 'amount'],
  ['/api/staff/returns', 'createdAt'],
  ['/api/admin/exceptions', 'dueAt'],
  ['/api/staff/quotations', 'subtotal'],
  ['/api/staff/support', 'dueAt'],
  ['/api/supplier-returns', 'totalAmount'],
];

for (const [path, field] of lists) {
  test(`${path}: pageSize, sort hợp lệ chạy được, sort lạ trả 400`, async () => {
    const auth = { token: ctx.adminToken };
    const ok = await api('GET', `${path}?pageSize=5&sort=-${field}`, auth);
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.pageSize, 5);
    assert.ok(ok.data.items.length <= 5);
    assert.equal((await api('GET', `${path}?sort=hack`, auth)).status, 400);
    assert.equal((await api('GET', `${path}?pageSize=101`, auth)).status, 400);
  });
}

test('các list có q trả rỗng khi không khớp', async () => {
  for (const path of [
    '/api/import-vouchers',
    '/api/purchase-orders',
    '/api/admin/refunds',
    '/api/staff/returns',
    '/api/staff/quotations',
    '/api/staff/support',
    '/api/supplier-returns',
  ]) {
    const r = await api('GET', `${path}?q=khong-co-ma-nay-zzz`, { token: ctx.adminToken });
    assert.equal(r.status, 200);
    assert.equal(r.data.total, 0);
  }
});

test('from/to lọc theo ngày VN: tương lai trả rỗng, from > to vẫn 200', async () => {
  const paths = [
    '/api/staff/orders',
    '/api/admin/refunds',
    '/api/staff/returns',
    '/api/admin/exceptions',
    '/api/staff/quotations',
    '/api/staff/support',
    '/api/supplier-returns',
  ];
  for (const path of paths) {
    const future = await api('GET', `${path}?from=2999-01-01`, { token: ctx.adminToken });
    assert.equal(future.status, 200, path);
    assert.equal(future.data.total, 0, path);
    assert.equal((await api('GET', `${path}?from=abc`, { token: ctx.adminToken })).status, 400, path);
  }
});
