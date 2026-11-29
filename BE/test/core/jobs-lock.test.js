import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import '../env.js';
import { pool } from '../../src/db.js';
import { runJob } from '../../src/jobs/index.js';

after(() => pool.end());

test('job: chạy song song cùng tên chỉ một lần thực thi, xong thì chạy lại được; lỗi vẫn nhả khóa', async () => {
  let n = 0;
  const job = { name: 'lock-test', run: async () => (await new Promise((r) => setTimeout(r, 200)), n++) };
  assert.deepEqual(await Promise.all([runJob(job), runJob(job)]), [true, false]);
  assert.equal(n, 1);
  assert.equal(await runJob(job), true);
  const bad = { name: 'lock-bad', run: async () => Promise.reject(new Error('x')) };
  await assert.rejects(runJob(bad), /x/);
  assert.equal(await runJob({ name: 'lock-bad', run: async () => {} }), true);
});
