import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, newStaff, newCustomer, query } from '../helpers.js';
import { generateSync } from 'otplib';
import { config } from '../../src/config.js';
import { createApp } from '../../src/app.js';
import { listOperations } from '../../src/openapi/openapi.js';
import { ADMIN_ONLY, ALL_PERMS, JOB_ROLES, PERMS } from '../../src/lib/permissions.js';

before(setup);
after(teardown);

const ID = '00000000-0000-4000-8000-000000000001';
const SAMPLES = {
  'todo.view': ['GET', '/api/admin/todo'],
  'order.read': ['GET', '/api/staff/orders'],
  'order.manage': ['POST', `/api/staff/orders/${ID}/cancel`, { reason: 'test' }],
  'return.manage': ['GET', '/api/staff/returns'],
  'support.manage': ['GET', '/api/staff/support'],
  'quote.manage': ['GET', '/api/staff/quotations'],
  'customer.read': ['GET', '/api/admin/customers'],
  'review.moderate': ['GET', '/api/admin/reviews'],
  'pos.sell': ['GET', '/api/staff/pos/shifts/current'],
  'pos.discount': ['GET', '/api/staff/pos/discount-policy'],
  'inventory.read': ['GET', '/api/inventory'],
  'inventory.write': ['POST', '/api/inventory/adjustments', {}],
  'inventory.approve': ['POST', `/api/stocktakes/${ID}/approve`, {}],
  'inventory.cost': ['POST', `/api/import-vouchers/${ID}/cost-adjustments`, {}],
  'supplier.read': ['GET', '/api/suppliers'],
  'supplier.write': ['POST', '/api/suppliers', {}],
  'supplier.pay': ['POST', `/api/suppliers/${ID}/payments`, {}],
  'catalog.manage': ['GET', '/api/admin/categories'],
  'marketing.manage': ['GET', '/api/admin/promotions'],
  'content.manage': ['GET', '/api/admin/content/pages'],
  'finance.report': ['GET', '/api/admin/reports/overview'],
  'finance.refund': ['GET', '/api/admin/refunds'],
  'finance.reconcile': ['GET', '/api/admin/reconcile/summary'],
  'exception.manage': ['GET', '/api/admin/exceptions'],
  'staff.manage': ['GET', '/api/admin/staff'],
  'account.lock': ['POST', `/api/admin/accounts/${ID}/lock`, {}],
  'system.manage': ['GET', '/api/admin/parameters'],
  'audit.read': ['GET', '/api/admin/audit-logs'],
  'pos.report': ['GET', '/api/admin/pos/shift-report'],
  'finance.replay': [
    'POST',
    '/api/admin/reconcile/sepay/replay',
    { transactions: [{ id: 'perm-test', transferAmount: 1000, transactionDate: '2026-01-01 00:00:00' }] },
  ],
};

const call = (token, perm) => {
  const [method, path, body] = SAMPLES[perm];
  return api(method, path, { token, body });
};
const allowed = async (token, perm) => {
  const r = await call(token, perm);
  return r.status !== 403 && r.status !== 401;
};
const setPerms = (staffId, body) => api('PUT', `/api/admin/staff/${staffId}/permissions`, { token: ctx.adminToken, body: { grant: [], deny: [], ...body } });
const staffWith = async (jobRole, extra = {}) => {
  const s = await newStaff(`pm${jobRole.toLowerCase()}`);
  const r = await setPerms(s.staffId, { jobRole, ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return s;
};

test('mọi quyền trong ma trận đều có route mẫu', () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...ALL_PERMS].sort());
});

for (const jobRole of Object.keys(JOB_ROLES)) {
  test(`ma trận vai trò ${jobRole}: chỉ làm được đúng bộ quyền mẫu`, async () => {
    const s = await staffWith(jobRole);
    for (const perm of ALL_PERMS) {
      assert.equal(await allowed(s.token, perm), JOB_ROLES[jobRole].perms.includes(perm), `${jobRole} / ${perm}`);
    }
  });
}

test('ADMIN làm được mọi thao tác; khách và người chưa đăng nhập thì không', async () => {
  const c = await newCustomer('pm');
  for (const perm of ALL_PERMS) {
    assert.equal(await allowed(ctx.adminToken, perm), true, `ADMIN / ${perm}`);
    assert.equal((await call(c.token, perm)).status, 403, `CUSTOMER / ${perm}`);
    assert.equal((await call(undefined, perm)).status, 401, `ẩn danh / ${perm}`);
  }
});

test('từ chối trả mã PERMISSION_DENIED; nhân viên mặc định GENERAL giữ quyền như trước', async () => {
  const s = await newStaff('pmdef');
  const r = await call(s.token, 'finance.report');
  assert.equal(r.status, 403);
  assert.equal(r.data.error.code, 'PERMISSION_DENIED');
  const [row] = await query('SELECT jobRole FROM Staff WHERE staffId = ?', [s.staffId]);
  assert.equal(row.jobRole, 'GENERAL');
  for (const perm of JOB_ROLES.GENERAL.perms) assert.equal(await allowed(s.token, perm), true, perm);
});

test('ghi đè quyền: cấp thêm, thu bớt, và chuẩn hóa phần trùng bộ mẫu', async () => {
  const s = await newStaff('pmov');
  let r = await setPerms(s.staffId, { jobRole: 'CASHIER', grant: ['finance.report', 'pos.sell'], deny: ['inventory.read', 'supplier.pay'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.grant, ['finance.report']);
  assert.deepEqual(r.data.deny, ['inventory.read']);
  assert.equal(await allowed(s.token, 'finance.report'), true);
  assert.equal(await allowed(s.token, 'inventory.read'), false);
  assert.equal(await allowed(s.token, 'pos.sell'), true);
  assert.equal(await allowed(s.token, 'finance.refund'), false);
  const g = await api('GET', `/api/admin/staff/${s.staffId}/permissions`, { token: ctx.adminToken });
  assert.equal(g.status, 200);
  assert.ok(g.data.effective.includes('finance.report') && !g.data.effective.includes('inventory.read'));
  r = await setPerms(s.staffId, { jobRole: 'CASHIER' });
  assert.deepEqual([r.data.grant, r.data.deny], [[], []]);
  assert.equal(await allowed(s.token, 'finance.report'), false);
});

test('chặn leo thang: nhân viên không tự cấp quyền, không cấp quyền chỉ ADMIN, không sửa ADMIN', async () => {
  const mgr = await staffWith('MANAGER');
  const other = await newStaff('pmtgt');
  for (const t of [mgr.token, (await newStaff('pmx')).token]) {
    assert.equal((await api('PUT', `/api/admin/staff/${other.staffId}/permissions`, { token: t, body: { jobRole: 'MANAGER' } })).status, 403);
    assert.equal((await api('GET', `/api/admin/staff/${other.staffId}/permissions`, { token: t })).status, 403);
    assert.equal((await api('PATCH', `/api/admin/staff/${other.staffId}`, { token: t, body: { role: 'ADMIN' } })).status, 403);
    assert.equal(
      (await api('POST', '/api/admin/staff', { token: t, body: { email: `x${Date.now()}@example.com`, fullName: 'x', position: 'x', role: 'ADMIN' } })).status,
      403,
    );
  }
  assert.equal((await staffWith('MANAGER')).token === mgr.token, false);
  assert.equal(await allowed(mgr.token, 'staff.manage'), false, 'MANAGER không có quyền chỉ ADMIN');

  for (const perm of Object.keys(ADMIN_ONLY)) {
    const r = await setPerms(other.staffId, { jobRole: 'GENERAL', grant: [perm] });
    assert.equal(r.status, 400, `${perm}: ${JSON.stringify(r.data)}`);
    assert.equal(await allowed(other.token, perm), false, perm);
  }
  assert.equal((await setPerms(other.staffId, { jobRole: 'GENERAL', grant: ['finance.report'], deny: ['finance.report'] })).status, 422);
  assert.equal((await setPerms(other.staffId, { jobRole: 'ROOT' })).status, 400);

  const { staffId: adminStaff } = await newStaff('pmadmt', 'ADMIN');
  const adm = await setPerms(adminStaff, { jobRole: 'CASHIER' });
  assert.equal(adm.status, 409);
  assert.equal(adm.data.error.code, 'ADMIN_HAS_ALL_PERMISSIONS');
});

test('quản trị viên cũng không tự đổi quyền của chính mình', async () => {
  const a = await newStaff('pmadm', 'ADMIN');
  const r = await api('PUT', `/api/admin/staff/${a.staffId}/permissions`, { token: a.token, body: { jobRole: 'CASHIER' } });
  assert.equal(r.status, 403);
  assert.equal(r.data.error.code, 'CANNOT_EDIT_OWN_PERMISSIONS');
});

test('đổi vai trò sang ADMIN rồi hạ xuống thì ghi đè cũ bị xóa', async () => {
  const s = await newStaff('pmrole');
  await setPerms(s.staffId, { jobRole: 'ACCOUNTANT', grant: ['catalog.manage'] });
  assert.equal((await api('PATCH', `/api/admin/staff/${s.staffId}`, { token: ctx.adminToken, body: { role: 'ADMIN' } })).status, 200);
  assert.equal((await api('PATCH', `/api/admin/staff/${s.staffId}`, { token: ctx.adminToken, body: { role: 'STAFF' } })).status, 200);
  const g = await api('GET', `/api/admin/staff/${s.staffId}/permissions`, { token: ctx.adminToken });
  assert.equal(g.data.jobRole, 'GENERAL');
  assert.deepEqual([g.data.grant, g.data.deny], [[], []]);
});

test('hiệu lực tức thì: cùng một token, đổi quyền là áp dụng ngay', async () => {
  const s = await staffWith('CASHIER');
  assert.equal(await allowed(s.token, 'finance.report'), false);
  await setPerms(s.staffId, { jobRole: 'CASHIER', grant: ['finance.report'] });
  assert.equal(await allowed(s.token, 'finance.report'), true);
  await setPerms(s.staffId, { jobRole: 'CASHIER', deny: ['pos.sell'] });
  assert.equal(await allowed(s.token, 'pos.sell'), false);
  assert.equal(await allowed(s.token, 'finance.report'), false);
  await setPerms(s.staffId, { jobRole: 'ACCOUNTANT' });
  assert.equal(await allowed(s.token, 'finance.report'), true);
  assert.equal(await allowed(s.token, 'pos.sell'), false);
  const lock = await api('POST', `/api/admin/accounts/${(await query('SELECT accountId FROM Staff WHERE staffId = ?', [s.staffId]))[0].accountId}/lock`, {
    token: ctx.adminToken,
    body: { reason: 'test' },
  });
  assert.equal(lock.status, 200);
  assert.equal((await call(s.token, 'finance.report')).status, 401);
});

test('tạo nhân viên kèm bộ quyền; /auth/me trả danh sách quyền', async () => {
  const email = `pmnew${Date.now()}@example.com`;
  const c = await api('POST', '/api/admin/staff', {
    token: ctx.adminToken,
    body: { email, fullName: 'Kế toán', position: 'Kế toán', role: 'STAFF', jobRole: 'ACCOUNTANT' },
  });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const g = await api('GET', `/api/admin/staff/${c.data.staffId}/permissions`, { token: ctx.adminToken });
  assert.equal(g.data.jobRole, 'ACCOUNTANT');
  const s = await staffWith('SUPPORT');
  const me = await api('GET', '/api/auth/me', { token: s.token });
  assert.deepEqual(me.data.permissions, [...JOB_ROLES.SUPPORT.perms].sort());
  assert.equal(me.data.profile.jobRole, 'SUPPORT');
  const list = await api('GET', '/api/admin/staff', { token: ctx.adminToken });
  assert.ok(list.data.items.every((x) => typeof x.jobRole === 'string'));
  const cat = await api('GET', '/api/admin/staff/permissions', { token: ctx.adminToken });
  assert.deepEqual(Object.keys(cat.data.permissions), Object.keys(PERMS));
});

const enable2fa = async (s) => {
  const { secret } = (await api('POST', '/api/auth/2fa/setup', { token: s.token })).data;
  const r = await api('POST', '/api/auth/2fa/enable', { token: s.token, body: { code: generateSync({ secret }) } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
};

test('gỡ 2FA hộ nhân viên: chỉ quản trị, thu hồi phiên, đăng nhập lại không cần mã', async () => {
  const s = await newStaff('pm2fa');
  assert.equal((await api('POST', `/api/admin/staff/${s.staffId}/reset-2fa`, { token: ctx.adminToken })).data.error.code, 'TOTP_NOT_ENABLED');
  await enable2fa(s);
  const other = await staffWith('MANAGER');
  assert.equal((await api('POST', `/api/admin/staff/${s.staffId}/reset-2fa`, { token: other.token })).status, 403);
  const r = await api('POST', `/api/admin/staff/${s.staffId}/reset-2fa`, { token: ctx.adminToken });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call(s.token, 'todo.view')).status, 401);
  const login = await api('POST', '/api/auth/login', { body: { email: s.email, password: 'Staff12345' } });
  assert.equal(login.status, 200);
  const a = await newStaff('pm2fadm', 'ADMIN');
  assert.equal((await api('POST', `/api/admin/staff/${a.staffId}/reset-2fa`, { token: a.token })).data.error.code, 'CANNOT_RESET_OWN_TOTP');
});

test('REQUIRE_STAFF_2FA: chưa bật 2FA thì bị chặn ở mọi route nghiệp vụ, bật xong dùng được', async () => {
  const s = await staffWith('MANAGER');
  config.require2fa = true;
  try {
    const r = await call(s.token, 'todo.view');
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, 'TOTP_SETUP_REQUIRED');
    assert.equal((await api('GET', '/api/auth/me', { token: s.token })).status, 200);
    await enable2fa(s);
    assert.equal(await allowed(s.token, 'todo.view'), true);
    assert.equal((await call(ctx.adminToken, 'todo.view')).data.error.code, 'TOTP_SETUP_REQUIRED');
  } finally {
    config.require2fa = false;
  }
});

const PROTECTED = /^\/api\/(staff|admin|suppliers|import-vouchers|supplier-returns|stock-issues|stocktakes|locations|lots|purchase-orders|inventory)(\/|$)/;
const ops = listOperations(createApp());

test('AN TOÀN: mọi route staff/admin/suppliers/import-vouchers/supplier-returns/purchase-orders/inventory đều khai báo perms', () => {
  const protectedOps = ops.filter((o) => PROTECTED.test(o.path));
  assert.ok(protectedOps.length > 100, `chỉ quét được ${protectedOps.length} route`);
  const missing = protectedOps.filter((o) => !o.perms?.length).map((o) => `${o.method.toUpperCase()} ${o.path}`);
  assert.deepEqual(missing, [], `route thiếu perms (đang mở cho mọi nhân viên): ${missing.join(', ')}`);
});

test('AN TOÀN: route nào đòi vai trò STAFF/ADMIN ở bất kỳ đâu cũng phải có perms (trừ 2FA của chính mình)', () => {
  const allowlist = /^\/api\/auth\/2fa\//;
  const missing = ops
    .filter((o) => o.roles?.some((r) => r === 'STAFF' || r === 'ADMIN') && !o.perms?.length && !allowlist.test(o.path))
    .map((o) => `${o.method.toUpperCase()} ${o.path}`);
  assert.deepEqual(missing, []);
});

test('AN TOÀN: mọi quyền khai báo đều được dùng ở ít nhất một route, và route chỉ dùng quyền có thật', () => {
  const used = new Set(ops.flatMap((o) => o.perms ?? []));
  assert.deepEqual(
    ALL_PERMS.filter((p) => !used.has(p)),
    [],
  );
  assert.deepEqual(
    [...used].filter((p) => !ALL_PERMS.includes(p)),
    [],
  );
});

test('OpenAPI ghi quyền của từng route', async () => {
  const spec = (await api('GET', '/api/openapi.json')).data;
  const op = spec.paths['/api/admin/reports/overview'].get;
  assert.deepEqual(op['x-permissions'], ['finance.report']);
  assert.match(op.description, /finance\.report/);
});
