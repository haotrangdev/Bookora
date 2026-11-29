import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, mkEdition, newCustomer, query, uuid, rnd } from '../helpers.js';
import { cleanupCarts } from '../../src/modules/cart/index.js';
import { cleanupAuth } from '../../src/modules/auth/index.js';
import { cleanupLogs } from '../../src/jobs/cleanup.js';
import { withTx } from '../../src/db.js';
import { invalidateParams } from '../../src/lib/params.js';

let ed1, ed2;
const exists = async (table, idCol, id) => (await query(`SELECT 1 AS ok FROM ${table} WHERE ${idCol} = ?`, [id])).length === 1;

before(async () => {
  await setup();
  ed1 = await mkEdition('Sách giỏ 1', 100000, 10);
  ed2 = await mkEdition('Sách giỏ 2', 100000, 10);
});
after(teardown);

async function addCartItem({ customerId = null, sessionId = null, editionId, daysOld }) {
  const cartItemId = uuid();
  await query(`INSERT INTO CartItem (cartItemId, customerId, sessionId, editionId, quantity, updatedAt) VALUES (?,?,?,?,1, NOW() - INTERVAL ? DAY)`, [
    cartItemId,
    customerId,
    sessionId,
    editionId,
    daysOld,
  ]);
  return cartItemId;
}

test('job dọn giỏ: giỏ khách vãng lai quá hạn (7 ngày) bị xóa, giỏ còn mới được giữ', async () => {
  const old = await addCartItem({ sessionId: `g-old-${rnd}`, editionId: ed1, daysOld: 8 });
  const fresh = await addCartItem({ sessionId: `g-new-${rnd}`, editionId: ed1, daysOld: 1 });
  await cleanupCarts();
  assert.equal(await exists('CartItem', 'cartItemId', old), false);
  assert.equal(await exists('CartItem', 'cartItemId', fresh), true);
});

test('job dọn giỏ: giỏ thành viên chỉ bị xóa khi TOÀN BỘ món đều quá hạn (90 ngày)', async () => {
  const stale = await newCustomer('cs');
  const staleItems = [
    await addCartItem({ customerId: stale.customerId, editionId: ed1, daysOld: 100 }),
    await addCartItem({ customerId: stale.customerId, editionId: ed2, daysOld: 120 }),
  ];
  const mixed = await newCustomer('cm');
  const mixedItems = [
    await addCartItem({ customerId: mixed.customerId, editionId: ed1, daysOld: 100 }),
    await addCartItem({ customerId: mixed.customerId, editionId: ed2, daysOld: 1 }),
  ];
  const active = await newCustomer('ca');
  const activeItem = await addCartItem({ customerId: active.customerId, editionId: ed1, daysOld: 3 });

  await cleanupCarts();

  for (const id of staleItems) assert.equal(await exists('CartItem', 'cartItemId', id), false, 'giỏ bỏ quên lâu ngày bị xóa');
  for (const id of mixedItems) assert.equal(await exists('CartItem', 'cartItemId', id), true, 'giỏ còn món mới thì giữ nguyên cả giỏ');
  assert.equal(await exists('CartItem', 'cartItemId', activeItem), true);
});

async function register(tag) {
  const email = `${tag}_${rnd}@example.com`;
  const r = await api('POST', '/api/auth/register', { body: { email, password: 'Matkhau123', fullName: `Khách ${tag}`, acceptTerms: true } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const [acc] = await query('SELECT accountId, status FROM Account WHERE email = ?', [email]);
  return { email, accountId: acc.accountId, status: acc.status };
}
const age = (accountId, days) => query('UPDATE Account SET createdAt = NOW() - INTERVAL ? DAY WHERE accountId = ?', [days, accountId]);
const addSession = (accountId, { expiredDaysAgo }) =>
  query(`INSERT INTO UserSession (sessionId, accountId, expiresAt) VALUES (?,?, NOW() - INTERVAL ? DAY)`, [uuid(), accountId, expiredDaysAgo]);

test('job dọn tài khoản: xóa tài khoản khách chưa xác thực quá hạn kèm hồ sơ, phiên, token; giữ các tài khoản còn lại', async () => {
  const stale = await register('stale');
  assert.equal(stale.status, 'UNVERIFIED');
  await age(stale.accountId, 30);
  await addSession(stale.accountId, { expiredDaysAgo: -1 });
  const staleCustomer = (await query('SELECT customerId FROM Customer WHERE accountId = ?', [stale.accountId]))[0].customerId;

  const recent = await register('recent');
  await age(recent.accountId, 1);

  const verified = await register('verified');
  await query(`UPDATE Account SET status='ACTIVE', emailVerifiedAt=NOW() WHERE accountId = ?`, [verified.accountId]);
  await age(verified.accountId, 365);

  const staff = await register('staffold');
  await query(`UPDATE Account SET role='STAFF', createdAt = NOW() - INTERVAL 30 DAY WHERE accountId = ?`, [staff.accountId]);

  assert.ok((await query('SELECT 1 FROM AuthToken WHERE accountId = ?', [stale.accountId])).length > 0, 'đăng ký sinh token xác thực email');

  await cleanupAuth();

  assert.equal(await exists('Account', 'accountId', stale.accountId), false);
  assert.equal(await exists('Customer', 'customerId', staleCustomer), false);
  assert.equal((await query('SELECT 1 FROM AuthToken WHERE accountId = ?', [stale.accountId])).length, 0);
  assert.equal((await query('SELECT 1 FROM UserSession WHERE accountId = ?', [stale.accountId])).length, 0);
  assert.equal(await exists('Account', 'accountId', recent.accountId), true, 'chưa xác thực nhưng còn trong hạn');
  assert.equal(await exists('Account', 'accountId', verified.accountId), true, 'đã xác thực thì không bao giờ bị xóa');
  assert.equal(await exists('Account', 'accountId', staff.accountId), true, 'chỉ dọn tài khoản khách hàng');
});

test('job dọn phiên và token: bỏ phiên/token hết hạn hơn 7 ngày, giữ phiên mới hết hạn và phiên còn hiệu lực', async () => {
  const acc = await register('sess');
  await query(`UPDATE Account SET status='ACTIVE', emailVerifiedAt=NOW() WHERE accountId = ?`, [acc.accountId]);
  await query('DELETE FROM AuthToken WHERE accountId = ?', [acc.accountId]);

  const sessions = { longGone: uuid(), justExpired: uuid(), valid: uuid() };
  for (const [key, daysAgo] of [
    ['longGone', 10],
    ['justExpired', 2],
    ['valid', -5],
  ]) {
    await query(`INSERT INTO UserSession (sessionId, accountId, expiresAt) VALUES (?,?, NOW() - INTERVAL ? DAY)`, [sessions[key], acc.accountId, daysAgo]);
  }
  const tokens = { longGone: uuid(), justExpired: uuid() };
  for (const [key, daysAgo] of [
    ['longGone', 10],
    ['justExpired', 2],
  ]) {
    await query(`INSERT INTO AuthToken (tokenId, accountId, tokenType, tokenHash, expiresAt) VALUES (?,?, 'RESET_PASSWORD', ?, NOW() - INTERVAL ? DAY)`, [
      tokens[key],
      acc.accountId,
      uuid().replaceAll('-', '').repeat(2),
      daysAgo,
    ]);
  }

  await cleanupAuth();

  assert.equal(await exists('UserSession', 'sessionId', sessions.longGone), false);
  assert.equal(await exists('UserSession', 'sessionId', sessions.justExpired), true);
  assert.equal(await exists('UserSession', 'sessionId', sessions.valid), true);
  assert.equal(await exists('AuthToken', 'tokenId', tokens.longGone), false);
  assert.equal(await exists('AuthToken', 'tokenId', tokens.justExpired), true);
});

const countWhere = async (table, where, params = []) => (await query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params))[0].n;
const addOutbox = (status, { sentDaysAgo = null, tag }) =>
  query(
    `INSERT INTO EmailOutbox (emailId, dedupeKey, toEmail, subject, body, status, sentAt) VALUES (?,?,?,?,?,?, IF(? IS NULL, NULL, NOW() - INTERVAL ? DAY))`,
    [uuid(), `${tag}-${uuid()}`, 'a@example.com', 'x', 'x', status, sentDaysAgo, sentDaysAgo],
  );
const addTxn = async (daysOld) => {
  const id = uuid();
  await query(
    `INSERT INTO PaymentTransaction (transactionId, provider, providerTxnId, amount, status, rawPayload, createdAt) VALUES (?, 'SEPAY', ?, 1000, 'SUCCESS', ?, NOW() - INTERVAL ? DAY)`,
    [id, `t01-${id}`, JSON.stringify({ a: 1 }), daysOld],
  );
  return id;
};

test('job dọn log: xóa IntegrationLog quá hạn theo lô (>5000 dòng), giữ log mới', async () => {
  const provider = `LOG_${rnd}`;
  await withTx(async (conn) => {
    await query('SET SESSION cte_max_recursion_depth = 10000', [], conn);
    await query(
      `INSERT INTO IntegrationLog (logId, provider, direction, createdAt)
       WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 5200) SELECT UUID(), ?, 'OUT', NOW() - INTERVAL 40 DAY FROM n`,
      [provider],
      conn,
    );
  });
  await query(`INSERT INTO IntegrationLog (logId, provider, direction, createdAt) VALUES (?,?, 'OUT', NOW() - INTERVAL 5 DAY)`, [uuid(), provider]);
  assert.equal(await countWhere('IntegrationLog', 'provider = ?', [provider]), 5201);
  await cleanupLogs();
  assert.equal(await countWhere('IntegrationLog', 'provider = ?', [provider]), 1);
});

test('job dọn log: chỉ xóa email ĐÃ GỬI quá hạn; email chờ/lỗi hoặc gửi gần đây được giữ', async () => {
  const tag = `ob-${rnd}`;
  await addOutbox('SENT', { sentDaysAgo: 40, tag });
  await addOutbox('SENT', { sentDaysAgo: 3, tag });
  await addOutbox('PENDING', { tag });
  await addOutbox('FAILED', { tag });
  await query(`UPDATE EmailOutbox SET createdAt = NOW() - INTERVAL 60 DAY WHERE dedupeKey LIKE ?`, [`${tag}-%`]);
  await cleanupLogs();
  const rows = await query(`SELECT status, sentAt FROM EmailOutbox WHERE dedupeKey LIKE ? ORDER BY status`, [`${tag}-%`]);
  assert.deepEqual(
    rows.map((r) => r.status),
    ['FAILED', 'PENDING', 'SENT'],
  );
  assert.ok(rows[2].sentAt > new Date(Date.now() - 10 * 86400_000), 'chỉ còn bản gửi gần đây');
});

test('job dọn log: rawPayload quá 90 ngày thành NULL nhưng giữ dòng giao dịch; giao dịch mới giữ payload', async () => {
  const old = await addTxn(100);
  const fresh = await addTxn(10);
  await cleanupLogs();
  const [o] = await query('SELECT rawPayload, amount FROM PaymentTransaction WHERE transactionId = ?', [old]);
  const [f] = await query('SELECT rawPayload FROM PaymentTransaction WHERE transactionId = ?', [fresh]);
  assert.equal(o.rawPayload, null);
  assert.equal(o.amount, 1000);
  assert.deepEqual(f.rawPayload, { a: 1 });
});

test('job dọn log: đổi tham số retention thì áp dụng ngay (LOG_RETAIN_DAYS)', async () => {
  const provider = `LP_${rnd}`;
  await query(`INSERT INTO IntegrationLog (logId, provider, direction, createdAt) VALUES (?,?, 'OUT', NOW() - INTERVAL 10 DAY)`, [uuid(), provider]);
  await cleanupLogs();
  assert.equal(await countWhere('IntegrationLog', 'provider = ?', [provider]), 1, 'mặc định 30 ngày: giữ');
  await query(`UPDATE SystemParameter SET paramValue = '7' WHERE paramKey = 'LOG_RETAIN_DAYS'`);
  invalidateParams();
  try {
    await cleanupLogs();
    assert.equal(await countWhere('IntegrationLog', 'provider = ?', [provider]), 0, 'giảm còn 7 ngày: xóa');
  } finally {
    await query(`UPDATE SystemParameter SET paramValue = '30' WHERE paramKey = 'LOG_RETAIN_DAYS'`);
    invalidateParams();
  }
});
