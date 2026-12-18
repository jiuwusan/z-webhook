import assert from 'node:assert/strict';

const [origin, mode] = process.argv.slice(2);
assert.ok(origin && ['initialize', 'verify'].includes(mode), 'Usage: node scripts/smoke-container.mjs <origin> initialize|verify');

async function get(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, `GET ${path}`);
  return response;
}

const home = await get('/');
assert.match(await home.text(), /<title>Z Webhook<\/title>/);
const script = await get('/auth.js');
assert.match(await script.text(), /api\/setup\/status/);
assert.deepEqual((await (await get('/api/health')).json()).data, { status: 'ok' });

const status = async () => (await (await get('/api/setup/status')).json()).data;
assert.deepEqual(await status(), { initialized: mode === 'verify' });

if (mode === 'initialize') {
  const response = await fetch(new URL('/api/setup/admin', origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Request': '1' },
    body: JSON.stringify({ username: 'smoke-admin', password: 'Smoke-only-6221' }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).code, 200, 'SQLite data volume must be writable');
  assert.deepEqual(await status(), { initialized: true });
}

console.log(`Container smoke passed (${mode}) at ${origin}`);
