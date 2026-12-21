require('reflect-metadata');

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');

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
