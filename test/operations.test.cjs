require('reflect-metadata');

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { databaseOptions } = require('../dist/database/database-options');
const { SendLogService } = require('../dist/service/send-log.service');

test('已有数据库升级后保留日志与项目渠道名称，扩展迁移可回退', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-upgrade-'));
  const options = databaseOptions(join(directory, 'db.sqlite'));
  let source;
  try {
    source = await new DataSource({ ...options, migrations: [options.migrations[0]] }).initialize();
    await source.query("INSERT INTO apps (id, name, code, key_hash, key_prefix) VALUES (1, '应用 A', 'a', 'key', 'prefix')");
    await source.query("INSERT INTO channels (id, name, type, webhook_url) VALUES (1, '群 A', 'feishu', 'url')");
    await source.query("INSERT INTO send_logs (request_id, app_id, channel_id, content, format, ok, duration_ms) VALUES ('old', 1, 1, '历史消息', 'text', 0, 10)");
    await source.destroy();
    source = await new DataSource({ ...options, migrations: options.migrations.slice(0, 2) }).initialize();
    assert.deepEqual(await source.query('SELECT content, app_name, channel_name, retry_of FROM send_logs'), [
      { content: '历史消息', app_name: '应用 A', channel_name: '群 A', retry_of: null },
    ]);
    await source.undoLastMigration();
    assert.deepEqual(await source.query('SELECT content FROM send_logs'), [{ content: '历史消息' }]);
    const columns = await source.query('PRAGMA table_info(send_logs)');
    assert.ok(!columns.some(({ name }) => name === 'retry_of'));
  } finally {
    try {
      if (source?.isInitialized) await source.destroy();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('管理员查询、重发、统计和设置由 HTTP 接口贯通，过期清理保留边界记录', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-operations-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'db.sqlite');
  const httpFetch = globalThis.fetch;
  const upstream = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 19021 }));
  let app;
  try {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/api';
    let cookie = '';
    const request = async (path, method = 'GET', data, headers = {}) => {
      const response = await httpFetch(base + path, {
        method,
        headers: {
          Cookie: cookie,
          'X-Webhook-Request': '1',
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      assert.equal(response.status, 200);
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response.json();
    };
    assert.equal((await request('/logs')).code, 1401);
    const admin = { username: 'admin', password: 'Current-secret-128' };
    await request('/setup/admin', 'POST', admin);
    assert.equal((await request('/auth/login', 'POST', admin)).code, 200);
    const oldSession = cookie;
    await request('/auth/login', 'POST', admin, { Cookie: '' });
    assert.notEqual(cookie, oldSession);

    assert.deepEqual((await request('/settings')).data, { retentionDays: 30, requestsPerMinute: 60, messagePrefix: '【Z Webhook】' });
    assert.equal((await request('/settings', 'PUT', { retentionDays: 6, requestsPerMinute: 2 })).code, 1400);
    const settings = { retentionDays: 7, requestsPerMinute: 1, messagePrefix: '【媒体服务】' };
    assert.equal((await request('/settings', 'PUT', { ...settings, messagePrefix: '第一行\n第二行' })).code, 1400);
    assert.equal((await request('/settings', 'PUT', { ...settings, messagePrefix: 'a'.repeat(65) })).code, 1400);
    assert.deepEqual((await request('/settings', 'PUT', settings)).data, settings);
    assert.equal((await request('/logs?from=2026-02-30T00:00:00Z')).code, 1400);
    assert.equal((await request('/logs?pageSize=101')).code, 1400);

    const channelInput = {
      name: '媒体群', type: 'feishu', enabled: true, webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/operations-test',
    };
    const channel = (await request('/channels', 'POST', channelInput)).data;
    const project = (await request('/apps', 'POST', {
      name: '媒体项目', code: 'media', enabled: true, channelIds: [channel.id],
    })).data;
    const auth = { Authorization: 'Bearer ' + project.apiKey };
    const notification = (await request('/v1/notify', 'POST', { title: '告警', content: '保留原正文', format: 'markdown' }, auth)).data;
    assert.equal(notification.succeeded, 0);
    assert.equal(JSON.parse(upstream.mock.calls[0].arguments[1].body).card.header.title.content, '【媒体服务】 告警');
    assert.equal((await request('/v1/notify', 'POST', { content: '被限流' }, auth)).code, 1429);

    const filtered = (await request(`/logs?projectId=${project.id}&channelId=${channel.id}&result=failure&page=1&pageSize=1`)).data;
    assert.equal(filtered.total, 1);
    const failure = filtered.items[0];
    assert.equal(failure.requestId, notification.requestId);
    assert.equal(failure.canResend, true);
    const details = (await request('/logs/' + failure.id)).data;
    assert.equal(details.content, '保留原正文');
    assert.equal(details.projectName, '媒体项目');
    assert.match(details.reason, /19021/);
    assert.equal((await request('/logs/' + failure.id + '/resend', 'POST', { requestId: 'different' })).code, 1409);
    const retrySettings = { ...settings, messagePrefix: '【统一通知】' };
    assert.equal((await request('/settings', 'PUT', retrySettings)).code, 200);
    assert.deepEqual((await request('/settings', 'PUT', { retentionDays: 7, requestsPerMinute: 1 })).data, retrySettings);
    upstream.mock.mockImplementation(async () => Response.json({ code: 0 }));
    const resent = (await request('/logs/' + failure.id + '/resend', 'POST', { requestId: failure.requestId })).data;
    assert.equal(resent.ok, true);
    assert.equal((await request('/logs/' + resent.logId)).data.retryOf, failure.id);
    assert.equal((await request('/logs/' + resent.logId + '/resend', 'POST', {})).code, 1409);
    const retryCard = JSON.parse(upstream.mock.calls[1].arguments[1].body).card;
    assert.equal(retryCard.header.title.content, '【统一通知】 告警');
    assert.equal(retryCard.elements[0].content, '保留原正文');
    assert.equal((await request('/channels/' + channel.id + '/test', 'POST', {})).data.ok, true);
    assert.match(JSON.parse(upstream.mock.calls[2].arguments[1].body).content.text, /^【统一通知】 测试通知/);

    const overview = (await request('/overview')).data;
    assert.deepEqual([overview.attempted, overview.succeeded, overview.channels, overview.projects], [3, 2, 1, 1]);
    assert.equal(overview.successRate, 2 / 3);
    assert.deepEqual(overview.recentFailures.map(({ id }) => id), [failure.id]);
    assert.equal((await request('/logs?result=success&page=2&pageSize=1')).data.items.length, 1);
    assert.equal((await request('/logs?from=2099-01-01T00:00:00Z')).data.total, 0);

    await request('/channels/' + channel.id, 'PUT', { ...channelInput, enabled: false });
    assert.equal((await request('/logs/' + failure.id + '/resend', 'POST', {})).code, 1409);
    await request('/channels/' + channel.id + '?confirm=true', 'DELETE');
    const historical = (await request('/logs/' + failure.id)).data;
    assert.equal(historical.channelId, null);
    assert.equal(historical.channelName, '媒体群');
    assert.equal(historical.canResend, false);

    const database = app.get(DataSource);
    const now = new Date(Date.now());
    const boundary = Math.floor(now.getTime() / 1000) * 1000 - 7 * 86_400_000;
    for (const [name, time] of [['expired', boundary - 1000], ['boundary', boundary]]) {
      const date = new Date(time).toISOString().slice(0, 19).replace('T', ' ');
      await database.query(`
        INSERT INTO send_logs (request_id, content, format, ok, duration_ms, created_at)
        VALUES (?, '清理边界', 'text', 1, 0, ?)
      `, [name, date]);
    }
    assert.equal(app.get(SendLogService).removeExpired(now), 1);
    assert.deepEqual(await database.query("SELECT request_id FROM send_logs WHERE request_id IN ('expired', 'boundary')"), [
      { request_id: 'boundary' },
    ]);

    assert.equal((await request('/auth/password', 'PUT', { currentPassword: 'wrong', newPassword: 'New-secret-839' })).code, 2401);
    assert.equal((await request('/auth/password', 'PUT', { currentPassword: admin.password, newPassword: 'New-secret-839' })).code, 200);
    assert.equal((await request('/auth/me', 'GET', undefined, { Cookie: oldSession })).code, 1401);
    assert.equal((await request('/auth/login', 'POST', admin)).code, 2401);
    assert.equal((await request('/auth/login', 'POST', { ...admin, password: 'New-secret-839' })).code, 200);

    await database.query(`
      INSERT INTO send_logs (request_id, content, format, ok, duration_ms, created_at)
      VALUES ('expired-on-start', '启动清理', 'text', 1, 0, ?)
    `, [new Date(boundary - 60_000).toISOString().slice(0, 19).replace('T', ' ')]);
    await app.close();
    app = undefined;
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.init();
    const reopened = app.get(DataSource);
    assert.deepEqual(await reopened.query("SELECT id FROM send_logs WHERE request_id = 'expired-on-start'"), []);
    assert.equal((await reopened.query("SELECT value FROM system_configs WHERE name = 'notification.settings'"))[0].value,
      JSON.stringify(retrySettings));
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
