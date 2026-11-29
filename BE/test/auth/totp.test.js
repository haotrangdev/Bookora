import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateSync } from 'otplib';
import { setup, teardown, api, newStaff, newCustomer, query } from '../helpers.js';

before(setup);
after(teardown);

test('2FA: bật bằng mã đúng, đăng nhập phải có mã, tắt thì đăng nhập lại như cũ', async () => {
  const s = await newStaff('totp', 'STAFF');
  const login = (otp) => api('POST', '/api/auth/login', { body: { email: s.email, password: 'Staff12345', otp } });
  assert.equal((await login()).status, 200);

  const setup = await api('POST', '/api/auth/2fa/setup', { token: s.token });
  assert.equal(setup.status, 200);
  assert.match(setup.data.otpauthUrl, /^otpauth:\/\/totp\//);
  const [{ secretEnc }] = await query('SELECT totpSecret AS secretEnc FROM Account WHERE email = ?', [s.email]);
  assert.ok(!secretEnc.toString().includes(setup.data.secret));

  assert.equal((await api('POST', '/api/auth/2fa/enable', { token: s.token, body: { code: '000000' } })).data.error.code, 'INVALID_OTP');
  assert.equal((await api('POST', '/api/auth/2fa/enable', { token: s.token, body: { code: generateSync({ secret: setup.data.secret }) } })).status, 200);

  const noOtp = await login();
  assert.equal(noOtp.status, 401);
  assert.equal(noOtp.data.error.code, 'OTP_REQUIRED');
  assert.equal((await login('000000')).data.error.code, 'INVALID_OTP');
  const ok = await login(generateSync({ secret: setup.data.secret }));
  assert.equal(ok.status, 200);

  assert.equal((await api('POST', '/api/auth/2fa/disable', { token: ok.data.token, body: { code: generateSync({ secret: setup.data.secret }) } })).status, 200);
  assert.equal((await login()).status, 200);
});

test('2FA: khách hàng không dùng được endpoint thiết lập', async () => {
  const c = await newCustomer('totp');
  assert.equal((await api('POST', '/api/auth/2fa/setup', { token: c.token })).status, 403);
});
