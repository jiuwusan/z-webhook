require('reflect-metadata');

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { readPort } = require('../dist/util/config');

test('PORT 默认是 3000，支持覆盖并拒绝无效端口', () => {
  assert.equal(readPort(undefined), 3000);
  assert.equal(readPort('3100'), 3100);
  for (const value of ['', '0', '-1', '65536', '80.5', 'abc']) {
    assert.throws(() => readPort(value), /PORT 必须是/);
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
    assert.deepEqual(await reopened.query('SELECT COUNT(*) AS count FROM migrations'), [{ count: 2 }]);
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
