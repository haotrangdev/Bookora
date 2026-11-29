import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const script = `
import('./src/routes/index.js').then(({ mountRoutes }) => {
  const paths = [];
  const app = { get() {}, use: (p) => paths.push(typeof p === 'string' ? p : null) };
  mountRoutes(app);
  console.log(JSON.stringify(paths));
  process.exit(0);
});`;

test('mọi /api/admin/<con> phải mount trước cặp router /api/admin', () => {
  const r = spawnSync(process.execPath, ['-e', script], {
    env: { PATH: process.env.PATH, NODE_ENV: 'test', DB_NAME: 'bookstore_test' },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const paths = JSON.parse(r.stdout.trim().split('\n').pop());
  const first = paths.indexOf('/api/admin');
  assert.ok(first > 0, 'không thấy mount /api/admin');
  const last = paths.lastIndexOf('/api/admin');
  assert.equal(last, paths.length - 1, '/api/admin (adminCatalogRouter) phải là mount cuối cùng');
  assert.equal(last - first, 1, 'chỉ được có đúng hai mount /api/admin liền nhau');
  paths.forEach((p, i) => {
    if (p?.startsWith('/api/admin/')) assert.ok(i < first, `${p} mount sau /api/admin nên sẽ bị chặn quyền`);
  });
});
