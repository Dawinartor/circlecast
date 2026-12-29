#!/usr/bin/env node
// Smoke test after a deploy: is CircleCast up and are the pages reachable?
//
//   node backend/scripts/smoke-test.mjs https://<function-app>.azurewebsites.net
//
// The URL can also come from CIRCLECAST_URL. With CIRCLECAST_FUNCTION_KEY set, the admin API
// (/api/manage/operator) is checked as well. Exit code 1 if anything failed, so it can run in
// a script or GitHub Actions. "degraded" from /api/health is a warning, not a failure.
// Needs Node 22 or newer (built-in fetch), no packages.

const base = (process.argv[2] || process.env.CIRCLECAST_URL || '').replace(/\/+$/, '');
const key = process.env.CIRCLECAST_FUNCTION_KEY;
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node backend/scripts/smoke-test.mjs https://<function-app>.azurewebsites.net');
  process.exit(2);
}

const TIMEOUT_MS = 30_000;   // the first request after a deploy can take a while (cold start)
const results = [];

async function get(path, headers = {}) {
  const start = Date.now();
  const res = await fetch(base + path, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { res, ms: Date.now() - start };
}

async function check(name, fn) {
  try {
    const { level, detail } = await fn();
    results.push({ name, level, detail });
  } catch (err) {
    results.push({ name, level: 'fail', detail: err.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} s` : err.message });
  }
}

function expect(res, status, type) {
  if (res.status !== status) throw new Error(`HTTP ${res.status}, expected ${status}`);
  const contentType = res.headers.get('content-type') || '';
  if (type && !contentType.startsWith(type)) throw new Error(`content type ${contentType || 'missing'}, expected ${type}`);
}

// Health first: it also wakes the app up for the other requests
await check('health', async () => {
  const { res, ms } = await get('/api/health');
  if (res.status !== 200 && res.status !== 503) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  const parts = Object.entries(body.checks || {})
    .map(([n, c]) => `${n} ${c.status}${c.note ? ` (${c.note})` : ''}`)
    .join(', ');
  const level = body.status === 'ok' ? 'ok' : body.status === 'degraded' ? 'warn' : 'fail';
  return { level, detail: `${body.status} in ${ms} ms: ${parts}` };
});

for (const [name, path, type] of [
  ['send page', '/api/compose', 'text/html'],
  ['send page (QR path)', '/api/s', 'text/html'],
  ['operator page', '/api/manage', 'text/html'],
  ['app', '/api/app/start', 'text/html'],
  ['moderator page', '/api/mod', 'text/html'],
  ['project page', '/api/projekt', 'text/html'],
  ['assets', '/api/assets/icon-192.png', 'image/png'],
]) {
  await check(name, async () => {
    const { res, ms } = await get(path);
    expect(res, 200, type);
    return { level: 'ok', detail: `${ms} ms` };
  });
}

if (key) {
  await check('admin API', async () => {
    const { res, ms } = await get('/api/manage/operator', { 'x-functions-key': key });
    expect(res, 200, 'application/json');
    return { level: 'ok', detail: `${ms} ms` };
  });
}

const icon = { ok: '✓', warn: '!', fail: '✗' };
for (const r of results) console.log(`${icon[r.level]} ${r.name.padEnd(11)} ${r.detail}`);
if (!key) console.log('  (admin API skipped, set CIRCLECAST_FUNCTION_KEY to check it)');

const failed = results.filter((r) => r.level === 'fail').length;
console.log(failed ? `\n${failed} check(s) failed` : '\nCircleCast is up');
process.exit(failed ? 1 : 0);
