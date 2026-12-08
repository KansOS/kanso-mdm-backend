#!/usr/bin/env node
// Indicator #2 (choice note): time between a session revocation and the
// first request rejected because of it. Target: < 1000ms.
'use strict';

const BASE = (process.env.BASE_URL || 'http://localhost:3302').replace(
  /\/$/,
  '',
);
const TARGET_MS = Number(process.env.TARGET_MS || 1000);

function sessionCookiePair(setCookieHeader) {
  const raw = setCookieHeader && setCookieHeader[0];
  if (!raw) throw new Error('Expected a Set-Cookie header.');
  return raw.split(';')[0];
}

async function main() {
  const email = `revocation-${Date.now()}-${Math.random().toString(36).slice(2)}@example.invalid`;
  const password = 'password123';

  const signup = await fetch(`${BASE}/v1/auth/signup`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password}),
  });
  if (signup.status !== 201) throw new Error(`signup failed: ${signup.status}`);

  const login = await fetch(`${BASE}/v1/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password}),
  });
  if (login.status !== 200) throw new Error(`login failed: ${login.status}`);
  const cookie = sessionCookiePair(
    login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')],
  );

  const before = await fetch(`${BASE}/v1/me`, {headers: {Cookie: cookie}});
  if (before.status !== 200)
    throw new Error(`/me before logout: expected 200, got ${before.status}`);

  const revokedAt = Date.now();
  const logout = await fetch(`${BASE}/v1/auth/logout`, {
    method: 'POST',
    headers: {Cookie: cookie},
  });
  if (logout.status !== 204) throw new Error(`logout failed: ${logout.status}`);

  const after = await fetch(`${BASE}/v1/me`, {headers: {Cookie: cookie}});
  const latencyMs = Date.now() - revokedAt;

  if (after.status !== 401) {
    throw new Error(
      `session still accepted after logout (status ${after.status}) — revocation did not take effect`,
    );
  }

  console.log(
    `measured revocation latency: ${latencyMs}ms (target: < ${TARGET_MS}ms)`,
  );
  if (latencyMs >= TARGET_MS) {
    console.error('FAIL: latency exceeds target');
    process.exit(1);
  }
  console.log('PASS');
}

main().catch(err => {
  console.error('FAIL:', err.message);
  process.exit(1);
});
