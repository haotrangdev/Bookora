import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const load = (env) =>
  spawnSync(process.execPath, ['-e', "import('./src/config.js').then((m)=>console.log(JSON.stringify(m.configWarnings())))"], {
    env: { PATH: process.env.PATH, NODE_ENV: 'test', ...env },
    encoding: 'utf8',
  });

test('env sai kiểu: dừng ngay và nêu đúng biến', () => {
  const r = load({ PORT: 'abc', STORAGE_DRIVER: 'ftp' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /PORT: phải là số nguyên/);
  assert.match(r.stderr, /STORAGE_DRIVER/);
});

test('env rỗng được coi như không đặt; thiếu SePay/GHN/SMTP được cảnh báo', () => {
  const r = load({ PORT: '', GHN_FROM_DISTRICT_ID: '' });
  assert.equal(r.status, 0, r.stderr);
  const w = JSON.parse(r.stdout);
  for (const k of ['SEPAY_BANK', 'SEPAY_API_KEY', 'GHN_TOKEN', 'SMTP_HOST'])
    assert.ok(
      w.some((m) => m.includes(k)),
      k,
    );
});

test('cấu hình đủ thì không còn cảnh báo SePay/GHN', () => {
  const r = load({ SEPAY_BANK: 'MB', SEPAY_ACCOUNT_NO: '1', SEPAY_ACCOUNT_NAME: 'X', SEPAY_API_KEY: 'k', GHN_TOKEN: 't', GHN_SHOP_ID: '1', SMTP_HOST: 'h' });
  assert.deepEqual(JSON.parse(r.stdout), []);
});

test('production: từ chối SEPAY_API_KEY là giá trị demo của .env.example', () => {
  const prod = { NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(32), DATA_ENC_KEY: 'b'.repeat(32), TRUST_PROXY: '1' };
  const bad = load({ ...prod, SEPAY_API_KEY: 'demo-sepay-key' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /SEPAY_API_KEY/);
  assert.equal(load({ ...prod, SEPAY_API_KEY: 'khoa-that' }).status, 0);
});
