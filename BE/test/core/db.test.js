import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pool, reportQuery } from '../../src/db.js';
import { config } from '../../src/config.js';
import { errorHandler } from '../../src/middleware/error.js';

after(() => pool.end());

const HEAVY = 'SELECT COUNT(*) AS n FROM information_schema.columns a, information_schema.columns b, information_schema.columns c';

const probe = (env) => {
  const code = `const { config } = await import('./src/config.js'); const { pool } = await import('./src/db.js'); const o = pool.pool.config;
    console.log(JSON.stringify({ limit: o.connectionLimit, queue: o.queueLimit, connect: o.connectionConfig.connectTimeout, keep: o.connectionConfig.enableKeepAlive, report: config.reportTimeoutMs })); await pool.end();`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, NODE_ENV: 'development', DB_NAME: 'x', ...env },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('pool đọc cấu hình từ env và bật keep-alive', () => {
  assert.deepEqual(probe({ DB_POOL: '7', DB_QUEUE_LIMIT: '33', DB_CONNECT_TIMEOUT: '4000', DB_REPORT_TIMEOUT_MS: '1500' }), {
    limit: 7,
    queue: 33,
    connect: 4000,
    keep: true,
    report: 1500,
  });
});

test('pool có giá trị mặc định hợp lý khi không đặt env', () => {
  const env = { DB_POOL: '', DB_QUEUE_LIMIT: '', DB_CONNECT_TIMEOUT: '', DB_REPORT_TIMEOUT_MS: '' };
  assert.deepEqual(probe(env), { limit: 20, queue: 100, connect: 10000, keep: true, report: 5000 });
});

test('reportQuery: truy vấn nhanh chạy bình thường, kể cả có tham số', async () => {
  const rows = await reportQuery('  SELECT ? AS v', [42]);
  assert.equal(rows[0].v, 42);
});

test('reportQuery: truy vấn quá hạn bị cắt với errno 3024 thay vì treo', async () => {
  const old = config.reportTimeoutMs;
  config.reportTimeoutMs = 200;
  try {
    const t = Date.now();
    await assert.rejects(reportQuery(HEAVY), (e) => e.errno === 3024);
    assert.ok(Date.now() - t < 3000);
  } finally {
    config.reportTimeoutMs = old;
  }
});

const run = (err) => {
  const out = {};
  const res = { status: (s) => ((out.status = s), res), json: (b) => ((out.body = b), res) };
  errorHandler(err, { method: 'GET', originalUrl: '/x' }, res, () => {});
  return out;
};

test('errorHandler: timeout báo cáo => 504 QUERY_TIMEOUT, hàng đợi đầy => 503 DB_BUSY', () => {
  const a = run(Object.assign(new Error('Query execution was interrupted'), { errno: 3024 }));
  assert.equal(a.status, 504);
  assert.equal(a.body.error.code, 'QUERY_TIMEOUT');
  const b = run(new Error('Queue limit reached.'));
  assert.equal(b.status, 503);
  assert.equal(b.body.error.code, 'DB_BUSY');
});
