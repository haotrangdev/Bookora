import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { config } from '../../src/config.js';
import { encryptText, decryptText, safeEqual } from '../../src/utils/security.js';

// Chạy ở thư mục tạm để không nạp nhầm BE/.env của máy dev.
const CONFIG_URL = pathToFileURL(new URL('../../src/config.js', import.meta.url).pathname).href;
const prod = (extra) =>
  spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `const { config } = await import(${JSON.stringify(CONFIG_URL)}); console.log(JSON.stringify(config.ghn.allowQueryToken))`],
    {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        JWT_SECRET: 'j'.repeat(40),
        DATA_ENC_KEY: 'd'.repeat(40),
        TRUST_PROXY: '1',
        ...extra,
      },
      encoding: 'utf8',
      cwd: tmpdir(),
    },
  );

test('production: bắt buộc DATA_ENC_KEY riêng, đủ dài, khác JWT_SECRET', () => {
  assert.equal(prod({}).status, 0);
  assert.match(prod({ DATA_ENC_KEY: '' }).stderr, /DATA_ENC_KEY/);
  assert.match(prod({ DATA_ENC_KEY: 'ngan' }).stderr, /DATA_ENC_KEY/);
  assert.match(prod({ DATA_ENC_KEY: 'j'.repeat(40) }).stderr, /khác JWT_SECRET/);
});

test('production: bắt buộc đặt TRUST_PROXY (kể cả 0)', () => {
  assert.match(prod({ TRUST_PROXY: undefined }).stderr, /TRUST_PROXY/);
  assert.equal(prod({ TRUST_PROXY: '0' }).status, 0);
});

test('production: token webhook GHN trên query mặc định tắt, bật bằng GHN_WEBHOOK_ALLOW_QUERY_TOKEN=1', () => {
  assert.equal(prod({}).stdout.trim(), 'false');
  assert.equal(prod({ GHN_WEBHOOK_ALLOW_QUERY_TOKEN: '1' }).stdout.trim(), 'true');
});

test('xoay khóa: giải mã được dữ liệu mã hóa bằng khóa cũ (DATA_ENC_KEY_PREV), khóa lạ thì lỗi', () => {
  const old = { key: config.dataKey, prev: config.dataKeyPrev };
  try {
    config.dataKey = 'khoa-cu-khoa-cu-khoa-cu-khoa-cu-123';
    const enc = encryptText('0123456789');
    config.dataKey = 'khoa-moi-khoa-moi-khoa-moi-khoa-moi-1';
    assert.throws(() => decryptText(enc));
    config.dataKeyPrev = ['khoa-cu-khoa-cu-khoa-cu-khoa-cu-123'];
    assert.equal(decryptText(enc), '0123456789');
  } finally {
    config.dataKey = old.key;
    config.dataKeyPrev = old.prev;
  }
});

test('safeEqual so sánh chuỗi không phụ thuộc độ dài, bỏ qua giá trị rỗng', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual(undefined, ''), true);
});
