import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, placeOrder, query, uuid } from '../helpers.js';
import { keyset } from '../../src/utils/pagination.js';

const A = () => ({ token: ctx.adminToken });
const S = () => ({ token: ctx.staffToken });
const opts = { limit: 3, column: 't.createdAt', id: 't.rowId' };
const row = (i) => ({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)), rowId: `id-${i}` });

async function walk(path, auth = A(), max = 300) {
  const items = [],
    sizes = [];
  let cursor = '';
  for (let i = 0; i < max; i++) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await api('GET', `${path}${sep}cursor=${encodeURIComponent(cursor)}`, auth);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.total, undefined);
    items.push(...r.data.items);
    sizes.push(r.data.items.length);
    if (!r.data.nextCursor) return { items, sizes };
    cursor = r.data.nextCursor;
  }
  throw new Error('không dừng');
}

before(setup);
after(teardown);

test('keyset thuần: trang đầu không có điều kiện, đủ trang thì có cursor, cuối danh sách thì null', () => {
  const k = keyset(opts);
  assert.equal(k.where, '');
  assert.deepEqual(k.params, []);
  assert.equal(k.orderBy, 't.createdAt DESC, t.rowId DESC');
  assert.equal(k.limit, 4);
  assert.equal(k.finish([row(5), row(4), row(3)]).nextCursor, null);
  assert.equal(k.finish([row(5), row(4)]).items.length, 2);
  const page = k.finish([row(5), row(4), row(3), row(2)]);
  assert.equal(page.items.length, 3);
  assert.ok(page.nextCursor);
  assert.equal(page.pageSize, 3);
});

test('keyset thuần: cursor mang đúng khóa của dòng cuối (ngày giữ nguyên là Date), cursor hỏng bị từ chối', () => {
  const next = keyset(opts).finish([row(5), row(4), row(3), row(2)]).nextCursor;
  const k = keyset({ ...opts, cursor: next });
  assert.equal(k.where, '(t.createdAt, t.rowId) < (?, ?)');
  assert.ok(k.params[0] instanceof Date);
  assert.equal(k.params[0].getTime(), row(3).createdAt.getTime());
  assert.equal(k.params[1], 'id-3');
  for (const bad of [
    '!!!',
    Buffer.from('[]').toString('base64url'),
    Buffer.from('{"a":1}').toString('base64url'),
    Buffer.from('[1,2]').toString('base64url'),
  ]) {
    assert.throws(
      () => keyset({ ...opts, cursor: bad }),
      (e) => e.status === 400 && e.code === 'INVALID_CURSOR',
    );
  }
});

test('nhật ký: duyệt hết 120 dòng cùng một thời điểm không sót, không trùng, đúng thứ tự', async () => {
  const entityType = `KS${Date.now()}`.slice(0, 20);
  const ids = Array.from({ length: 120 }, () => uuid());
  await query('INSERT INTO AuditLog (logId, action, entityType, createdAt) VALUES ?', [
    ids.map((id) => [id, 'TEST', entityType, new Date('2026-03-01T00:00:00Z')]),
  ]);
  const { items, sizes } = await walk(`/api/admin/audit-logs?entityType=${entityType}`);
  assert.deepEqual(sizes, [50, 50, 20]);
  assert.equal(new Set(items.map((i) => i.logId)).size, 120);
  assert.deepEqual(
    items.map((i) => i.logId),
    [...ids].sort().reverse(),
  );

  const offset = await api('GET', `/api/admin/audit-logs?entityType=${entityType}&page=3`, A());
  assert.equal(offset.data.total, 120);
  assert.equal(offset.data.items.length, 20);

  const bad = await api('GET', '/api/admin/audit-logs?cursor=xyz', A());
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.code, 'INVALID_CURSOR');
});

test('nhật ký: kết hợp bộ lọc và cursor chỉ trả dòng thỏa bộ lọc', async () => {
  const type = `KF${Date.now()}`.slice(0, 20);
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push([uuid(), i % 2 ? 'ODD' : 'EVEN', type, new Date(Date.UTC(2026, 3, 1, 0, 0, i))]);
  await query('INSERT INTO AuditLog (logId, action, entityType, createdAt) VALUES ?', [rows]);
  const { items } = await walk(`/api/admin/audit-logs?entityType=${type}&action=odd`);
  assert.equal(items.length, 30);
  assert.ok(items.every((i) => i.action === 'ODD'));
  const times = items.map((i) => new Date(i.createdAt).getTime());
  assert.deepEqual(
    times,
    [...times].sort((a, b) => b - a),
  );
});

test('biến động kho: keyset theo từng ấn bản, trùng thời điểm vẫn đủ', async () => {
  const edition = await mkEdition('Sách keyset kho', 90000, 0);
  const at = new Date('2026-02-01T00:00:00Z');
  await query('INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter, createdAt) VALUES ?', [
    Array.from({ length: 45 }, (_, i) => [uuid(), edition, 'IMPORT', 1, i + 1, at]),
  ]);
  const { items, sizes } = await walk(`/api/inventory/${edition}/movements`, S());
  assert.deepEqual(sizes, [20, 20, 5]);
  assert.equal(new Set(items.map((i) => i.movementId)).size, 45);
  const offset = await api('GET', `/api/inventory/${edition}/movements?page=1`, S());
  assert.equal(offset.data.total, 45);
});

test('danh sách đơn của nhân viên: keyset duyệt hết, đơn mới tạo đều có mặt đúng một lần, thứ tự mới nhất trước', async () => {
  const edition = await mkEdition('Sách keyset đơn', 50000, 100);
  const made = [];
  for (let i = 0; i < 22; i++) made.push((await placeOrder('COD', { editionId: edition })).order.orderId);
  const { items } = await walk('/api/staff/orders', S());
  const seen = items.map((o) => o.orderId);
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(made.every((id) => seen.includes(id)));
  const keys = items.map((o) => [new Date(o.createdAt).getTime(), o.orderId]);
  const sorted = [...keys].sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : -1));
  assert.deepEqual(keys, sorted);

  const offset = await api('GET', '/api/staff/orders?page=1', S());
  assert.equal(offset.data.items.length, 20);
  assert.ok(offset.data.total >= 22);
  const cod = await api('GET', '/api/staff/orders?status=PENDING_PAYMENT&cursor=', S());
  assert.equal(cod.status, 200);
});
