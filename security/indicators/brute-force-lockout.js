#!/usr/bin/env node
// Indicator #3 (choice note): every authentication route locks out after a
// bounded number of invalid attempts. Target: 100% of the 3 routes covered.
'use strict';

const crypto = require('node:crypto');

const BASE = (process.env.BASE_URL || 'http://localhost:3302').replace(
  /\/$/,
  '',
);
const MAX_ATTEMPTS = 5;
const PASSWORD = 'password123';

function sessionCookiePair(response) {
  const raw = (response.headers.getSetCookie?.() ?? [
    response.headers.get('set-cookie'),
  ])[0];
  if (!raw) throw new Error('Expected a Set-Cookie header.');
  return raw.split(';')[0];
}

function post(path, body, extraHeaders) {
  return fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...extraHeaders},
    body: JSON.stringify(body),
  });
}

function totpCode(base32Secret, step) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of base32Secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const key = Buffer.from(bytes);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(step));
  const hash = crypto.createHmac('sha1', key).update(message).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary = (hash.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(binary).padStart(6, '0');
}

async function signupAndLogin(email) {
  const signup = await post('/v1/auth/signup', {email, password: PASSWORD});
  if (signup.status !== 201) throw new Error(`signup failed: ${signup.status}`);
  const login = await post('/v1/auth/login', {email, password: PASSWORD});
  if (login.status !== 200) throw new Error(`login failed: ${login.status}`);
  return sessionCookiePair(login);
}

async function enableTotp(cookie) {
  const setup = await post('/v1/auth/totp/setup', {}, {Cookie: cookie});
  if (setup.status !== 200)
    throw new Error(`totp/setup failed: ${setup.status}`);
  const {secret} = await setup.json();
  const step = Math.floor(Date.now() / 30000);
  const enable = await post(
    '/v1/auth/totp/enable',
    {code: totpCode(secret, step)},
    {Cookie: cookie},
  );
  if (enable.status !== 200)
    throw new Error(`totp/enable failed: ${enable.status}`);
  return secret;
}

async function assertLocksAfterMaxAttempts(label, attempt) {
  const statuses = [];
  for (let i = 0; i < MAX_ATTEMPTS + 1; i++) statuses.push(await attempt());
  const firstFive = statuses.slice(0, MAX_ATTEMPTS);
  const sixth = statuses[MAX_ATTEMPTS];
  const ok = firstFive.every(s => s === 401) && sixth === 429;
  console.log(`${label}: ${JSON.stringify(statuses)} ${ok ? 'PASS' : 'FAIL'}`);
  return ok;
}

async function main() {
  const results = [];

  const loginEmail = `brute-login-${Date.now()}@example.invalid`;
  const loginSignup = await post('/v1/auth/signup', {
    email: loginEmail,
    password: PASSWORD,
  });
  if (loginSignup.status !== 201)
    throw new Error(`signup failed: ${loginSignup.status}`);
  results.push(
    await assertLocksAfterMaxAttempts(
      '/auth/login',
      async () =>
        (
          await post('/v1/auth/login', {
            email: loginEmail,
            password: 'wrong-password',
          })
        ).status,
    ),
  );

  const totpEmail = `brute-totp-${Date.now()}@example.invalid`;
  const totpCookie = await signupAndLogin(totpEmail);
  await enableTotp(totpCookie);
  const totpMfaLogin = await post('/v1/auth/login', {
    email: totpEmail,
    password: PASSWORD,
  });
  const {mfaToken: totpMfaToken} = await totpMfaLogin.json();
  results.push(
    await assertLocksAfterMaxAttempts(
      '/auth/login/totp',
      async () =>
        (
          await post('/v1/auth/login/totp', {
            mfaToken: totpMfaToken,
            code: '000000',
          })
        ).status,
    ),
  );

  const recoveryEmail = `brute-recovery-${Date.now()}@example.invalid`;
  const recoveryCookie = await signupAndLogin(recoveryEmail);
  await enableTotp(recoveryCookie);
  const recoveryMfaLogin = await post('/v1/auth/login', {
    email: recoveryEmail,
    password: PASSWORD,
  });
  const {mfaToken: recoveryMfaToken} = await recoveryMfaLogin.json();
  results.push(
    await assertLocksAfterMaxAttempts(
      '/auth/login/recovery',
      async () =>
        (
          await post('/v1/auth/login/recovery', {
            mfaToken: recoveryMfaToken,
            recoveryCode: '0000-0000-0000-0000',
          })
        ).status,
    ),
  );

  const coverage = results.filter(Boolean).length;
  console.log(
    `coverage: ${coverage}/${results.length} routes locked as expected`,
  );
  if (coverage !== results.length) {
    console.error('FAIL: not all authentication routes enforce the lockout');
    process.exit(1);
  }
  console.log('PASS');
}

main().catch(err => {
  console.error('FAIL:', err.message);
  process.exit(1);
});
