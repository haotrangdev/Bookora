import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, newStaff, newCustomer, query, rnd } from '../helpers.js';

before(setup);
after(async () => {
  await query('DELETE FROM ContentPage WHERE slug LIKE ?', [`t-${rnd}%`]);
  await query('DELETE FROM Banner WHERE title LIKE ?', [`T${rnd}%`]);
  await query('UPDATE SiteInfo SET sellerName = NULL, taxCode = NULL, phone = NULL, complaintResponseDays = 7');
  await teardown();
});

const admin = (method, path, body) => api(method, `/api/admin/content${path}`, { token: ctx.adminToken, body });
const hour = 3_600_000;
const iso = (offset) => new Date(Date.now() + offset * hour).toISOString();

test('trang nội dung: chỉ trang đã xuất bản hiện ra công khai, lọc theo loại', async () => {
  const pub = await admin('POST', '/pages', {
    slug: `t-${rnd}-doi-tra`,
    title: 'Chính sách đổi trả',
    kind: 'POLICY',
    body: '# Đổi trả',
    isPublished: true,
    sortOrder: 2,
  });
  const draft = await admin('POST', '/pages', { slug: `t-${rnd}-nhap`, title: 'Bản nháp', body: 'chưa đăng' });
  const faq = await admin('POST', '/pages', { slug: `t-${rnd}-faq`, title: 'Hỏi đáp', kind: 'FAQ', body: 'Q&A', isPublished: true, sortOrder: 1 });
  assert.deepEqual([pub.status, draft.status, faq.status], [201, 201, 201]);
  assert.equal(draft.data.isPublished, 0);

  const all = (await api('GET', '/api/content/pages')).data.filter((p) => p.slug.startsWith(`t-${rnd}`));
  assert.deepEqual(
    all.map((p) => p.slug),
    [`t-${rnd}-faq`, `t-${rnd}-doi-tra`],
  );
  assert.equal(all[0].body, undefined);
  assert.deepEqual(
    (await api('GET', '/api/content/pages?kind=POLICY')).data.filter((p) => p.slug.startsWith(`t-${rnd}`)).map((p) => p.slug),
    [`t-${rnd}-doi-tra`],
  );

  const one = await api('GET', `/api/content/pages/t-${rnd}-doi-tra`);
  assert.equal(one.status, 200);
  assert.equal(one.data.body, '# Đổi trả');
  assert.equal((await api('GET', `/api/content/pages/t-${rnd}-nhap`)).status, 404);
  assert.equal((await api('GET', '/api/content/pages/khong-co-trang-nay')).status, 404);
});

test('trang nội dung: sửa, xuất bản, trùng slug, slug sai, xóa; có nhật ký', async () => {
  const slug = `t-${rnd}-sua`;
  const made = await admin('POST', '/pages', { slug, title: 'Gốc', body: 'v1' });
  const id = made.data.pageId;
  assert.equal((await admin('POST', '/pages', { slug, title: 'Trùng', body: 'x' })).data.error.code, 'PAGE_SLUG_TAKEN');
  assert.equal((await admin('POST', '/pages', { slug: 'Sai Slug', title: 'x', body: 'x' })).status, 400);
  assert.equal((await admin('PATCH', `/pages/${id}`, { kind: 'BLOG' })).status, 400);

  const patched = await admin('PATCH', `/pages/${id}`, { body: 'v2', isPublished: true });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.title, 'Gốc');
  assert.equal((await api('GET', `/api/content/pages/${slug}`)).data.body, 'v2');
  assert.equal((await admin('PATCH', `/pages/${id}`, { isPublished: false })).status, 200);
  assert.equal((await api('GET', `/api/content/pages/${slug}`)).status, 404);

  const logs = await query(`SELECT action FROM AuditLog WHERE entityType = 'CONTENT_PAGE' AND entityId = ? ORDER BY createdAt`, [id]);
  assert.deepEqual(logs.map((l) => l.action).sort(), ['CREATE', 'UPDATE', 'UPDATE']);
  assert.equal((await admin('DELETE', `/pages/${id}`)).data.removed, true);
  assert.equal((await admin('DELETE', `/pages/${id}`)).status, 404);
  assert.equal((await admin('PATCH', `/pages/${id}`, { title: 'x' })).status, 404);
});

test('banner: chỉ hiện banner đang bật và trong thời gian chạy, lọc theo vị trí', async () => {
  const mk = (suffix, extra) => admin('POST', '/banners', { title: `T${rnd}-${suffix}`, imageUrl: 'https://cdn.example.com/a.webp', ...extra });
  const made = await Promise.all([
    mk('live', { sortOrder: 2 }),
    mk('first', { sortOrder: 1, linkUrl: 'https://example.com/sale', startAt: iso(-1), endAt: iso(1) }),
    mk('off', { isActive: false }),
    mk('future', { startAt: iso(1) }),
    mk('expired', { endAt: iso(-1) }),
    mk('strip', { position: 'HOME_STRIP' }),
  ]);
  assert.ok(
    made.every((r) => r.status === 201),
    JSON.stringify(made.map((r) => r.data)),
  );
  const mine = (res) => res.data.filter((b) => b.title.startsWith(`T${rnd}`)).map((b) => b.title.split('-')[1]);
  assert.deepEqual(mine(await api('GET', '/api/content/banners')), ['strip', 'first', 'live']);
  assert.deepEqual(mine(await api('GET', '/api/content/banners?position=HOME_HERO')), ['first', 'live']);
  assert.deepEqual(mine(await api('GET', '/api/content/banners?position=HOME_STRIP')), ['strip']);
  assert.equal(mine(await admin('GET', '/banners')).length, 6);

  const off = made[2].data.bannerId;
  assert.equal((await admin('PATCH', `/banners/${off}`, { isActive: true })).status, 200);
  assert.ok(mine(await api('GET', '/api/content/banners')).includes('off'));
  assert.equal((await admin('DELETE', `/banners/${off}`)).data.removed, true);
  assert.ok(!mine(await api('GET', '/api/content/banners')).includes('off'));
});

test('banner: kiểm tra liên kết http(s) và khoảng thời gian', async () => {
  const body = { title: `T${rnd}-bad`, imageUrl: 'https://cdn.example.com/a.webp' };
  assert.equal((await admin('POST', '/banners', { ...body, imageUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin('POST', '/banners', { ...body, linkUrl: 'ftp://x.example.com' })).status, 400);
  assert.equal((await admin('POST', '/banners', { ...body, startAt: iso(2), endAt: iso(1) })).status, 400);
  assert.equal((await admin('POST', '/banners', { ...body, position: 'FOOTER' })).status, 400);
});

test('thông tin người bán: công khai, sửa từng phần, xóa bằng null, kiểm tra hạn xử lý khiếu nại', async () => {
  const before = (await api('GET', '/api/content/site')).data;
  assert.equal(before.sellerName, null);
  assert.equal(before.complaintResponseDays, 7);

  const put = await admin('PUT', '/site', {
    sellerName: 'Công ty Bookora',
    taxCode: '0312345678',
    complaintEmail: 'khieunai@bookora.vn',
    complaintResponseDays: 5,
  });
  assert.equal(put.status, 200);
  assert.equal(put.data.taxCode, '0312345678');
  const next = await admin('PUT', '/site', { phone: '028 1234 5678', taxCode: null });
  assert.equal(next.data.taxCode, null);
  assert.equal(next.data.sellerName, 'Công ty Bookora');
  assert.equal(next.data.complaintResponseDays, 5);
  assert.deepEqual((await api('GET', '/api/content/site')).data, next.data);

  assert.equal((await admin('PUT', '/site', { complaintResponseDays: 0 })).status, 400);
  assert.equal((await admin('PUT', '/site', { tradeNoticeUrl: 'not-a-url' })).status, 400);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType = 'SITE_INFO'`);
  assert.ok(n >= 2);
});

test('quản trị nội dung cần quyền content.manage; khách và người chưa đăng nhập bị chặn', async () => {
  const staff = await newStaff(`ct${rnd}`);
  const customer = await newCustomer(`ct${rnd}`);
  const page = { slug: `t-${rnd}-quyen`, title: 'x', body: 'x' };
  for (const token of [staff.token, customer.token, undefined]) {
    const r = await api('POST', '/api/admin/content/pages', { token, body: page });
    assert.ok([401, 403].includes(r.status), `token ${token ? 'có' : 'không'}: ${r.status}`);
  }
  const grant = await api('PUT', `/api/admin/staff/${staff.staffId}/permissions`, {
    token: ctx.adminToken,
    body: { jobRole: 'GENERAL', grant: ['content.manage'], deny: [] },
  });
  assert.equal(grant.status, 200, JSON.stringify(grant.data));
  assert.equal((await api('POST', '/api/admin/content/pages', { token: staff.token, body: page })).status, 201);
});
