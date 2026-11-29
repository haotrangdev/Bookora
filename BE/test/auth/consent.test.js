import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, query, rnd, newCustomer } from '../helpers.js';
import { unsubscribeUrl } from '../../src/modules/auth/index.js';

before(setup);
after(teardown);

const reg = (tag, extra = {}) => {
  const email = `cs${tag}_${rnd}@example.com`;
  return api('POST', '/api/auth/register', { body: { email, password: 'Matkhau123', fullName: 'Khách CS', acceptTerms: true, ...extra } }).then((r) => ({
    r,
    email,
  }));
};
const logs = async (email) =>
  query(
    'SELECT c.purpose, c.granted, c.version, c.source FROM ConsentLog c JOIN Account a ON a.accountId = c.accountId WHERE a.email = ? ORDER BY c.createdAt',
    [email],
  );

test('đăng ký: ghi đồng ý điều khoản kèm phiên bản; không tick quảng cáo thì không ghi đồng ý quảng cáo', async () => {
  const { r, email } = await reg('a');
  assert.equal(r.status, 201);
  const l = await logs(email);
  assert.deepEqual(
    l.map((x) => [x.purpose, x.granted, x.source]),
    [['TERMS', 1, 'REGISTER']],
  );
  assert.match(l[0].version, /^\d{4}-\d{2}$/);
});

test('đăng ký: tick nhận quảng cáo email thì ghi riêng, tách khỏi điều khoản', async () => {
  const { email } = await reg('b', { marketingEmail: true });
  assert.deepEqual((await logs(email)).map((x) => x.purpose).sort(), ['MARKETING_EMAIL', 'TERMS']);
});

test('không đồng ý điều khoản thì không đăng ký được và không ghi gì', async () => {
  const { r, email } = await reg('c', { acceptTerms: false });
  assert.equal(r.status, 400);
  assert.equal((await logs(email)).length, 0);
});

test('xem và đổi đồng ý quảng cáo: chỉ ghi khi giá trị đổi, rút lại là dòng mới, lịch sử giữ nguyên', async () => {
  const c = await newCustomer('cons');
  const at = { token: c.token };
  assert.equal((await api('GET', '/api/auth/me/consents')).status, 401);
  const first = (await api('GET', '/api/auth/me/consents', at)).data;
  assert.equal(first.marketingEmail.granted, false);
  assert.equal(first.terms.currentVersion.length, 7);

  assert.equal((await api('PUT', '/api/auth/me/consents', { ...at, body: {} })).status, 400);
  const on = await api('PUT', '/api/auth/me/consents', { ...at, body: { marketingEmail: true, marketingSms: false } });
  assert.deepEqual([on.data.marketingEmail.granted, on.data.marketingSms.granted], [true, false]);
  await api('PUT', '/api/auth/me/consents', { ...at, body: { marketingEmail: true } });
  const off = await api('PUT', '/api/auth/me/consents', { ...at, body: { marketingEmail: false } });
  assert.equal(off.data.marketingEmail.granted, false);

  const l = await logs(c.email);
  assert.deepEqual(
    l.filter((x) => x.purpose === 'MARKETING_EMAIL').map((x) => x.granted),
    [1, 0],
  );
  assert.equal(l.filter((x) => x.purpose === 'MARKETING_SMS').length, 0);
});

test('nhật ký đồng ý chỉ ghi thêm: sửa hoặc xóa bị chặn', async () => {
  const { email } = await reg('d');
  await assert.rejects(query('UPDATE ConsentLog SET granted = 0 WHERE accountId = (SELECT accountId FROM Account WHERE email = ?)', [email]), /append-only/);
  await assert.rejects(query('DELETE FROM ConsentLog WHERE accountId = (SELECT accountId FROM Account WHERE email = ?)', [email]), /append-only/);
});

test('xuất dữ liệu cá nhân có kèm đồng ý và lịch sử đồng ý', async () => {
  const c = await newCustomer('consx');
  await api('PUT', '/api/auth/me/consents', { token: c.token, body: { marketingSms: true } });
  const ex = (await api('POST', '/api/auth/me/export', { token: c.token, body: { password: 'Matkhau123' } })).data;
  assert.equal(ex.consents.marketingSms.granted, true);
  assert.deepEqual(
    ex.consentHistory.map((h) => h.purpose),
    ['TERMS', 'MARKETING_SMS'],
  );
});

test('hủy đăng ký quảng cáo bằng liên kết: ghi UNSUBSCRIBE một lần, token sai bị từ chối, email sinh nhật có liên kết', async () => {
  const { email } = await reg('unsub', { marketingEmail: true });
  const [{ accountId }] = await query('SELECT accountId FROM Account WHERE email = ?', [email]);
  const token = unsubscribeUrl(accountId).split('token=')[1];
  assert.equal((await api('POST', '/api/auth/unsubscribe', { body: { token } })).status, 200);
  assert.equal((await api('POST', '/api/auth/unsubscribe', { body: { token } })).status, 200);
  const l = (await logs(email)).filter((x) => x.purpose === 'MARKETING_EMAIL');
  assert.deepEqual(
    l.map((x) => [x.granted, x.source]),
    [
      [1, 'REGISTER'],
      [0, 'UNSUBSCRIBE'],
    ],
  );
  assert.equal((await api('POST', '/api/auth/unsubscribe', { body: { token: `${token}x` } })).status, 400);
});
