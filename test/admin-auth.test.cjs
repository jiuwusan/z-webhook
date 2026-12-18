require('reflect-metadata');

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { AdminSessions, sessionLifetime } = require('../dist/service/admin-sessions');

test('会话过期后失效，连续五次登录失败锁定十分钟', (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const sessions = new AdminSessions();
  const first = sessions.create('admin');
  const second = sessions.create('admin', first);
  assert.equal(sessions.user(first), undefined);
  assert.deepEqual(sessions.user(second), { username: 'admin' });
  now += sessionLifetime;
  assert.equal(sessions.user(second), undefined);

  for (let attempt = 0; attempt < 5; attempt++) sessions.beginLogin('127.0.0.1')(false);
  assert.throws(() => sessions.beginLogin('127.0.0.1'), { code: 1429 });
  sessions.beginLogin('127.0.0.2')(true);
  now += 10 * 60 * 1000 - 1;
  assert.throws(() => sessions.beginLogin('127.0.0.1'), { code: 1429 });
  now++;
  sessions.beginLogin('127.0.0.1')(true);
});

test('唯一管理员初始化、登录 Cookie、重启和退出通过真实 HTTP 验证', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-auth-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'db.sqlite');

  let app;
  let origin;
  const credentials = { username: 'test-admin', password: 'Test-password-123' };

  async function start() {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  }

  async function request(path, options = {}) {
    const response = await fetch(origin + '/api' + path, options);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { body: await response.json(), cookie: response.headers.get('set-cookie') };
  }

  function post(body, cookie) {
    return {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Request': '1',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    };
  }

  try {
    await start();
    assert.deepEqual((await request('/setup/status')).body.data, { initialized: false });
    assert.equal((await request('/auth/me')).body.code, 1401);

    const missingHeader = post(credentials);
    delete missingHeader.headers['X-Webhook-Request'];
    assert.equal((await request('/setup/admin', missingHeader)).body.code, 1403);
    assert.equal((await request('/setup/admin', post({ ...credentials, password: 'weak' }))).body.code, 1400);
    assert.equal((await request('/setup/admin', { ...post(credentials), body: '{' })).body.code, 1400);

    const initializations = await Promise.all([
      request('/setup/admin', post(credentials)),
      request('/setup/admin', post(credentials)),
    ]);
    assert.deepEqual(initializations.map(({ body }) => body.code).sort((left, right) => left - right), [200, 1409]);
    assert.deepEqual((await request('/setup/status')).body.data, { initialized: true });
    const [row] = await app.get(DataSource).query('SELECT value FROM system_configs WHERE name = ?', ['auth.admin']);
    assert.doesNotMatch(row.value, /Test-password-123/);
    assert.match(JSON.parse(row.value).passwordHash, /^[a-f0-9]{64}$/);

    const loggedIn = await request('/auth/login', post(credentials));
    assert.deepEqual(loggedIn.body.data, { username: credentials.username });
    assert.match(loggedIn.cookie, /HttpOnly/);
    assert.match(loggedIn.cookie, /SameSite=Strict/);
    const oldCookie = loggedIn.cookie.split(';')[0];
    const oldSession = { headers: { Cookie: oldCookie } };
    assert.deepEqual((await request('/auth/me', oldSession)).body.data, { username: credentials.username });

    await app.close();
    app = undefined;
    await start();
    assert.equal((await request('/auth/me', oldSession)).body.code, 1401);
    const nextLogin = await request('/auth/login', post(credentials));
    assert.equal(nextLogin.body.code, 200);
    const cookie = nextLogin.cookie.split(';')[0];
    assert.notEqual(cookie, oldCookie);
    const loggedOut = await request('/auth/logout', post({}, cookie));
    assert.equal(loggedOut.body.code, 200);
    assert.match(loggedOut.cookie, /Expires=Thu, 01 Jan 1970/);
    assert.equal((await request('/auth/me', { headers: { Cookie: cookie } })).body.code, 1401);

    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await request('/auth/login', post({ ...credentials, password: 'Wrong-password' }));
      assert.equal(result.body.code, 2401);
      assert.equal(result.cookie, null);
    }
    assert.equal((await request('/auth/login', post(credentials))).body.code, 1429);
  } finally {
    try {
      await app?.close();
    } finally {
      if (previousPath === undefined) delete process.env.DATABASE_PATH;
      else process.env.DATABASE_PATH = previousPath;
      await rm(directory, { recursive: true, force: true });
    }
  }
});
