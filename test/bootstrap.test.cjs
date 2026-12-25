require('reflect-metadata');

const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');

test('静态页面、Manifest 和前端脚本仅使用相对路径，支持挂在任意非根子路径下', async () => {
  const publicDir = join(__dirname, '..', 'public');
  const html = await readFile(join(publicDir, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /\b(?:href|src)="\//u);

  const manifest = JSON.parse(await readFile(join(publicDir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.id, './');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(manifest.icons.length > 0 && manifest.icons.every((icon) => !icon.src.startsWith('/')));

  const files = (await readdir(publicDir)).filter((name) => name.endsWith('.js'));
  for (const file of files) {
    const content = await readFile(join(publicDir, file), 'utf8');
    assert.doesNotMatch(content, /\b(?:fetch|callApi|callAdminApi)\(\s*['"`]\//u, `${file} must not use root-absolute API paths`);
  }
});

test('空库启动后可访问健康检查，重启保留数据且各迁移只执行一次', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'data', 'webhook.sqlite');

  let app;
  try {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const response = await fetch(new URL('/api/health', await app.getUrl()));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { code: 200, message: '成功', data: { status: 'ok' } });

    const database = app.get(DataSource);
    assert.deepEqual(await database.query('PRAGMA journal_mode'), [{ journal_mode: 'wal' }]);
    assert.deepEqual(await database.query('PRAGMA foreign_keys'), [{ foreign_keys: 1 }]);
    await database.query('INSERT INTO system_configs (name, value) VALUES (?, ?)', ['test.setting', '{}']);
    await app.close();
    app = undefined;

    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.init();
    const reopened = app.get(DataSource);
    assert.deepEqual(await reopened.query('SELECT name, value FROM system_configs'), [
      { name: 'test.setting', value: '{}' },
    ]);
    assert.deepEqual(await reopened.query('SELECT COUNT(*) AS count FROM migrations'), [{ count: 4 }]);
    const columns = await reopened.query('PRAGMA table_info(apps)');
    assert.ok(columns.some(({ name, notnull }) => name === 'key_ciphertext' && notnull === 1));
    await reopened.undoLastMigration();
    assert.deepEqual(await reopened.query("SELECT name FROM sqlite_master WHERE name = 'admin_sessions'"), []);
    await reopened.runMigrations();
    assert.deepEqual(await reopened.query("SELECT name FROM sqlite_master WHERE name = 'admin_sessions'"), [{ name: 'admin_sessions' }]);
  } finally {
    try {
      await app?.close();
    } finally {
      if (previousPath === undefined) {
        delete process.env.DATABASE_PATH;
      } else {
        process.env.DATABASE_PATH = previousPath;
      }
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('通过子路径反向代理剥离前缀并改写 Cookie Path 后，页面、静态资源与鉴权链路均正常', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-subpath-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'data', 'webhook.sqlite');

  let app;
  let proxy;
  try {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    app.useStaticAssets(join(__dirname, '..', 'public'));
    await app.listen(0, '127.0.0.1');
    const upstream = await app.getUrl();

    proxy = createServer(async (req, res) => {
      if (req.url === '/webhook') {
        res.writeHead(301, { Location: '/webhook/' }).end();
        return;
      }
      if (!req.url?.startsWith('/webhook/')) {
        res.writeHead(404).end();
        return;
      }
      const stripped = req.url.slice('/webhook'.length);
      const body = ['GET', 'HEAD'].includes(req.method ?? 'GET')
        ? undefined
        : Buffer.concat(await Array.fromAsync(req));
      const headers = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (key !== 'host' && value !== undefined) headers[key] = value;
      }
      const upstreamRes = await fetch(new URL(stripped, upstream), { method: req.method, headers, body });
      const outHeaders = {};
      upstreamRes.headers.forEach((value, key) => {
        if (key === 'set-cookie') return;
        outHeaders[key] = value;
      });
      const setCookies = upstreamRes.headers.getSetCookie().map((c) => c.replace(/Path=\/api\b/iu, 'Path=/webhook/api'));
      if (setCookies.length) outHeaders['set-cookie'] = setCookies;
      res.writeHead(upstreamRes.status, outHeaders);
      res.end(Buffer.from(await upstreamRes.arrayBuffer()));
    });
    await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const proxyOrigin = `http://127.0.0.1:${proxy.address().port}`;
    const pageBase = `${proxyOrigin}/webhook/`;

    const redirectRes = await fetch(new URL('/webhook', proxyOrigin), { redirect: 'manual' });
    assert.equal(redirectRes.status, 301);
    assert.equal(redirectRes.headers.get('location'), '/webhook/');

    const pageRes = await fetch(pageBase);
    assert.equal(pageRes.status, 200);
    assert.match(await pageRes.text(), /<script src="auth\.js" defer><\/script>/);

    const jsRes = await fetch(new URL('auth.js', pageBase));
    assert.equal(jsRes.status, 200);

    const apiHealth = await fetch(new URL('api/health', pageBase));
    assert.equal(apiHealth.status, 200);
    assert.deepEqual((await apiHealth.json()).data, { status: 'ok' });

    const setupRes = await fetch(new URL('api/setup/admin', pageBase), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Request': '1' },
      body: JSON.stringify({ username: 'subpath-admin', password: 'Password123' }),
    });
    assert.equal((await setupRes.json()).code, 200);

    const loginRes = await fetch(new URL('api/auth/login', pageBase), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Request': '1' },
      body: JSON.stringify({ username: 'subpath-admin', password: 'Password123' }),
    });
    assert.equal((await loginRes.json()).code, 200);
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /Path=\/webhook\/api/u);

    const meRes = await fetch(new URL('api/auth/me', pageBase), {
      headers: { Cookie: setCookie.split(';')[0] },
    });
    assert.deepEqual((await meRes.json()).data, { username: 'subpath-admin' });
  } finally {
    try {
      await new Promise((resolve) => (proxy ? proxy.close(resolve) : resolve()));
      await app?.close();
    } finally {
      if (previousPath === undefined) {
        delete process.env.DATABASE_PATH;
      } else {
        process.env.DATABASE_PATH = previousPath;
      }
      await rm(directory, { recursive: true, force: true });
    }
  }
});
