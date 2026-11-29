import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import '../env.js';
import { config } from '../../src/config.js';
import { put, remove, signedUrl, publicUrl } from '../../src/lib/storage.js';

const key = `files/t-${Date.now()}.pdf`;
const file = () =>
  fs.access(`${config.storage.dir}/${key}`).then(
    () => true,
    () => false,
  );

test('local: put/remove ghi và xóa tệp riêng; ảnh bìa có URL công khai dưới /uploads', async () => {
  await put(key, Buffer.from('%PDF-x'));
  assert.equal(await file(), true);
  await remove(key);
  assert.equal(await file(), false);
  await remove(key);
  assert.equal(publicUrl('covers/a.webp'), '/uploads/covers/a.webp');
});

test('local: liên kết ký hết hạn hoặc bị sửa thì 403, đường dẫn ngoài thư mục bị chặn', async () => {
  const { setup, teardown, ctx } = await import('../helpers.js');
  await setup();
  try {
    await put(key, Buffer.from('%PDF-x'));
    const get = (u) => fetch(`${ctx.baseUrl}${u}`);
    const url = await signedUrl(key, { filename: 'a.pdf' });
    assert.equal((await get(url)).status, 200);
    assert.equal((await get(url.replace('a.pdf', 'b.pdf'))).status, 403);
    assert.equal((await get(url.replace(/sig=(.)/, (_, c) => `sig=${c === '0' ? '1' : '0'}`))).status, 403);
    assert.equal((await get(await signedUrl(key, { expires: -1 }))).status, 403);
    assert.equal((await get(`/api/files/${key}`)).status, 403);
    assert.equal((await get(`/api/files/..%2Fpackage.json?exp=9999999999&sig=x`)).status, 403);
    await remove(key);
    assert.equal((await get(url)).status, 404);
  } finally {
    await teardown();
  }
});

test('s3: liên kết tải ký sẵn có chữ ký, hết hạn và tên tệp; URL công khai theo CDN', async () => {
  const old = { ...config.storage };
  Object.assign(config.storage, {
    driver: 's3',
    bucket: 'bk',
    endpoint: 'http://127.0.0.1:9000',
    forcePathStyle: true,
    accessKeyId: 'k',
    secretAccessKey: 's',
    publicUrl: 'https://cdn.example.com/',
  });
  try {
    const u = new URL(await signedUrl('files/x.pdf', { expires: 120, filename: 'Sách.pdf' }));
    assert.equal(u.pathname, '/bk/files/x.pdf');
    assert.equal(u.searchParams.get('X-Amz-Expires'), '120');
    assert.ok(u.searchParams.get('X-Amz-Signature'));
    assert.ok(u.searchParams.get('response-content-disposition').includes('attachment'));
    assert.equal(publicUrl('covers/a.webp'), 'https://cdn.example.com/covers/a.webp');
  } finally {
    Object.assign(config.storage, old);
  }
});
