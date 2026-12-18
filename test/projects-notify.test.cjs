require('reflect-metadata');

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { ProjectRateLimit } = require('../dist/service/project-rate-limit.service');

test('通知限流按项目计数，达到 60 次后等待窗口到期', (context) => {
  let now = 100_000;
  context.mock.method(Date, 'now', () => now);
  const limits = new ProjectRateLimit({ read: () => ({ requestsPerMinute: 60 }) });
  for (let count = 0; count < 60; count++) limits.allow(1);
  assert.throws(() => limits.allow(1), { code: 1429 });
  limits.allow(2);
  now += 60_000;
  limits.allow(1);
  limits.remove(1);
  for (let count = 0; count < 60; count++) limits.allow(1);
  assert.throws(() => limits.allow(1), { code: 1429 });
});

test('项目与绑定原子保存，公开接口始终按当前 Key 指定的模式投递', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-projects-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'db.sqlite');
  const httpFetch = globalThis.fetch;
  const calls = [];
  let failed = new Set();
  let inFlight = 0;
  let maxInFlight = 0;
  context.mock.method(globalThis, 'fetch', async (target) => {
    const channel = target.hostname === 'oapi.dingtalk.com'
      ? target.searchParams.get('access_token') : target.pathname.split('/').at(-1);
    calls.push(channel);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await delay(channel === 'main-channel' ? 15 : 1);
    inFlight--;
    const code = failed.has(channel) ? 19021 : 0;
    return Response.json(target.hostname === 'oapi.dingtalk.com' ? { errcode: code } : { code });
  });

  let app;
  try {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    let cookie = '';
    async function request(path, method = 'GET', data, apiKey) {
      const headers = {};
      if (path.startsWith('/v1/')) {
        if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
      } else {
        headers.Cookie = cookie;
        if (method !== 'GET') headers['X-Webhook-Request'] = '1';
      }
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await httpFetch(origin + '/api' + path, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      });
      assert.equal(response.status, 200);
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response.json();
    }

    assert.equal((await request('/apps')).code, 1401);
    assert.equal((await request('/apps/1/reveal-key', 'POST', {})).code, 1401);
    assert.equal((await request('/v1/notify', 'POST', { content: 'test' })).code, 1401);
    const admin = { username: 'admin', password: 'Test-admin-2026' };
    assert.equal((await request('/setup/admin', 'POST', admin)).code, 200);
    assert.equal((await request('/auth/login', 'POST', admin)).code, 200);

    const primary = (await request('/channels', 'POST', {
      name: '媒体通知群', type: 'feishu', enabled: true, webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/main-channel',
    })).data.id;
    const backup = (await request('/channels', 'POST', {
      name: '运维告警群', type: 'dingtalk', enabled: true, webhookUrl: 'https://oapi.dingtalk.com/robot/send?access_token=backup-channel',
    })).data.id;
    const disabled = (await request('/channels', 'POST', {
      name: '暂停渠道', type: 'feishu', enabled: false, webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/disabled-channel',
    })).data.id;
    const project = { name: '媒体工作流', code: 'z-media-workflow', enabled: true, channelIds: [primary, disabled, backup] };
    const badProject = { ...project, channelIds: [99999] };
    assert.equal((await request('/apps', 'POST', badProject)).code, 1400);
    assert.deepEqual((await request('/apps')).data, []);
    assert.equal((await request('/apps', 'POST', { ...project, channelIds: [primary, primary] })).code, 1400);

    const created = (await request('/apps', 'POST', project)).data;
    assert.match(created.apiKey, /^zwh_[A-Za-z0-9_-]{43}$/);
    assert.equal(created.deliveryMode, 'failover');
    assert.equal(created.keyPrefix, created.apiKey.slice(0, 8));
    assert.deepEqual(created.channels.map((channel) => channel.id), [primary, disabled, backup]);
    const database = app.get(DataSource);
    const [stored] = await database.query('SELECT key_hash, key_ciphertext FROM apps WHERE id = ?', [created.id]);
    assert.equal(stored.key_hash, createHash('sha256').update(created.apiKey).digest('hex'));
    assert.ok(Buffer.isBuffer(stored.key_ciphertext));
    assert.equal(stored.key_ciphertext.includes(created.apiKey), false);
    assert.doesNotMatch(JSON.stringify((await request('/apps')).data), new RegExp(created.apiKey));
    assert.equal((await request('/apps', 'POST', project)).code, 1409);

    const projectForm = { name: project.name, enabled: true, channelIds: [primary] };
    const generated = (await request('/apps', 'POST', projectForm)).data;
    const secondGenerated = (await request('/apps', 'POST', projectForm)).data;
    assert.match(generated.code, /^[a-z0-9][a-z0-9_-]{0,63}$/);
    assert.notEqual(generated.code, secondGenerated.code);
    const generatedPath = '/apps/' + generated.id;
    const keyUrl = origin + '/api' + generatedPath + '/reveal-key';
    const missingHeader = await httpFetch(keyUrl, { method: 'POST', headers: { Cookie: cookie } });
    assert.equal((await missingHeader.json()).code, 1403);
    const reveal = await httpFetch(keyUrl, { method: 'POST', headers: { Cookie: cookie, 'X-Webhook-Request': '1' } });
    assert.equal(reveal.headers.get('cache-control'), 'no-store');
    assert.equal((await reveal.json()).data.apiKey, generated.apiKey);
    const renamed = await request(generatedPath, 'PUT', { ...projectForm, name: '重命名项目' });
    assert.equal(renamed.data.code, generated.code);
    assert.equal(renamed.data.name, '重命名项目');
    assert.equal((await request('/v1/channels', 'GET', undefined, generated.apiKey)).code, 200);
    const reissued = (await request(generatedPath + '/reset-key', 'POST', {})).data.apiKey;
    assert.equal((await request(generatedPath + '/reveal-key', 'POST', {})).data.apiKey, reissued);
    assert.equal((await request('/v1/channels', 'GET', undefined, generated.apiKey)).code, 1401);
    assert.equal((await request(generatedPath, 'DELETE')).code, 200);
    assert.equal((await request('/apps/' + secondGenerated.id, 'DELETE')).code, 200);

    const path = '/apps/' + created.id;
    assert.equal((await request(path, 'PUT', { ...badProject, name: '应当回滚' })).code, 1400);
    assert.equal((await request('/apps')).data[0].name, project.name);

    const read = await request('/v1/channels', 'GET', undefined, created.apiKey);
    assert.deepEqual(read.data.channels.map(({ id, priority, enabled }) => [id, priority, enabled]),
      [[primary, 1, true], [disabled, 2, false], [backup, 3, true]]);
    assert.doesNotMatch(JSON.stringify(read.data), /main-channel|backup-channel|webhook|secret/i);

    async function notify(apiKey, data = { content: '下载完成' }, query = '') {
      return request('/v1/notify' + query, 'POST', data, apiKey);
    }
    assert.equal((await notify(created.apiKey, { content: '拒绝', channels: [primary] })).code, 1400);
    assert.equal((await notify(created.apiKey, { content: '拒绝', deliveryMode: 'all' })).code, 1400);
    assert.equal((await notify(created.apiKey, { content: '拒绝' }, '?channel=1')).code, 1400);
    assert.equal((await notify(created.apiKey, { content: ' ' })).code, 1400);
    assert.deepEqual(calls, []);

    const succeeded = (await notify(created.apiKey)).data;
    assert.deepEqual([succeeded.attempted, succeeded.succeeded], [1, 1]);
    assert.deepEqual(calls.splice(0), ['main-channel']);

    failed = new Set(['main-channel']);
    const fallback = (await notify(created.apiKey)).data;
    assert.deepEqual(calls.splice(0), ['main-channel', 'backup-channel']);
    assert.deepEqual(fallback.results.map(({ channelId, ok }) => [channelId, ok]), [[primary, false], [backup, true]]);
    const rows = await database.query('SELECT channel_id, ok FROM send_logs WHERE request_id = ? ORDER BY id', [fallback.requestId]);
    assert.deepEqual(rows, [{ channel_id: primary, ok: 0 }, { channel_id: backup, ok: 1 }]);

    failed.add('backup-channel');
    const exhausted = (await notify(created.apiKey)).data;
    assert.deepEqual([exhausted.attempted, exhausted.succeeded], [2, 0]);
    assert.deepEqual(calls.splice(0), ['main-channel', 'backup-channel']);

    const all = { ...projectForm, deliveryMode: 'all', channelIds: [backup, disabled, primary] };
    const updated = await request(path, 'PUT', all);
    assert.equal(updated.code, 200);
    assert.equal(updated.data.code, project.code);
    failed = new Set(['main-channel']);
    maxInFlight = 0;
    const parallel = (await notify(created.apiKey)).data;
    assert.equal(maxInFlight, 2);
    assert.deepEqual(calls.splice(0), ['backup-channel', 'main-channel']);
    assert.deepEqual(parallel.results.map(({ channelId, ok }) => [channelId, ok]), [[backup, true], [primary, false]]);
    assert.ok((await request('/apps')).data[0].lastUsedAt);
    const newKey = (await request(path + '/reset-key', 'POST', {})).data.apiKey;
    assert.notEqual(newKey, created.apiKey);
    assert.equal((await notify(created.apiKey)).code, 1401);
    assert.equal((await request('/v1/channels', 'GET', undefined, newKey)).data.deliveryMode, 'all');

    assert.equal((await request(path, 'PUT', { ...all, channelIds: [disabled] })).code, 200);
    const noChannels = (await notify(newKey)).data;
    assert.deepEqual([noChannels.attempted, noChannels.succeeded, noChannels.results], [0, 0, []]);
    assert.equal((await request(path, 'PUT', { ...all, enabled: false })).code, 200);
    assert.equal((await notify(newKey)).code, 1401);
    assert.equal((await request(path, 'PUT', all)).code, 200);
    assert.equal((await request(path, 'DELETE')).code, 200);
    assert.equal((await notify(newKey)).code, 1401);
    assert.deepEqual(calls, []);
    assert.deepEqual(await database.query('SELECT * FROM app_channels'), []);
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
