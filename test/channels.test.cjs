require('reflect-metadata');

const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { WebhookDeliveryService } = require('../dist/service/webhook-delivery.service');

const feishu = { type: 'feishu', webhook_url: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo-token', secret: 'test-secret' };
const dingtalk = { type: 'dingtalk', webhook_url: 'https://oapi.dingtalk.com/robot/send?access_token=demo-token', secret: 'test-secret' };

test('飞书与钉钉发送使用各自的消息格式和 HMAC 签名，拒绝重定向', async (context) => {
  const send = new WebhookDeliveryService({ read: () => ({ messagePrefix: '【Z Webhook】' }) });
  const message = { title: '发布', content: '测试消息', format: 'markdown' };
  const now = 1797577200456;
  context.mock.method(Date, 'now', () => now);
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0 }));

  assert.deepEqual(await send.send(feishu, message), { ok: true });
  const [target, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(target.href, feishu.webhook_url);
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  const seconds = String(Math.floor(now / 1000));
  const sign = createHmac('sha256', seconds + '\n' + feishu.secret).digest('base64');
  assert.deepEqual(JSON.parse(options.body), {
    msg_type: 'interactive',
    card: {
      header: { title: { tag: 'plain_text', content: '【Z Webhook】 发布' } },
      elements: [{ tag: 'markdown', content: '测试消息' }],
    },
    timestamp: seconds,
    sign,
  });

  fetchMock.mock.mockImplementation(async () => Response.json({ errcode: 0 }));
  assert.deepEqual(await send.send(dingtalk, message), { ok: true });
  const [dingTarget, dingOptions] = fetchMock.mock.calls[1].arguments;
  assert.equal(dingTarget.searchParams.get('timestamp'), String(now));
  assert.equal(dingTarget.searchParams.get('sign'), createHmac('sha256', dingtalk.secret).update(now + '\n' + dingtalk.secret).digest('base64'));
  assert.deepEqual(JSON.parse(dingOptions.body), {
    msgtype: 'markdown', markdown: { title: '【Z Webhook】 发布', text: '### 【Z Webhook】 发布\n\n测试消息' },
  });

  await send.send(dingtalk, { content: '测试消息' });
  assert.equal(JSON.parse(fetchMock.mock.calls[2].arguments[1].body).text.content, '【Z Webhook】 测试消息');
  await send.send(dingtalk, { content: '【Z Webhook】 测试消息' });
  assert.equal(JSON.parse(fetchMock.mock.calls[3].arguments[1].body).text.content, '【Z Webhook】 测试消息');
});

test('投递失败结果只包含脱敏业务码、HTTP 状态或超时信息', async (context) => {
  const send = new WebhookDeliveryService({ read: () => ({ messagePrefix: '' }) });
  const message = { content: '测试' };
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ StatusCode: 0 }));
  assert.deepEqual(await send.send(feishu, message), { ok: true });
  assert.equal(JSON.parse(fetchMock.mock.calls[0].arguments[1].body).content.text, '测试');
  fetchMock.mock.mockImplementation(async () => Response.json({ errcode: 310000, errmsg: 'test-secret demo-token' }));
  assert.deepEqual(await send.send(dingtalk, message), { ok: false, reason: '钉钉返回发送失败（业务码 310000）' });
  fetchMock.mock.mockImplementation(async () => new Response('bad gateway', { status: 502 }));
  assert.deepEqual(await send.send(feishu, message), { ok: false, reason: '上游返回 HTTP 502' });
  fetchMock.mock.mockImplementation(async () => new Response('invalid JSON'));
  assert.equal((await send.send(feishu, message)).reason, '上游响应不是有效的 JSON');
  context.mock.method(AbortSignal, 'timeout', (milliseconds) => {
    assert.equal(milliseconds, 10_000);
    return AbortSignal.abort();
  });
  fetchMock.mock.mockImplementation(async (_url, { signal }) => signal.throwIfAborted());
  assert.equal((await send.send(feishu, message)).reason, 'Webhook 请求超时');
});

test('通知渠道接口验证会话、配置脱敏、留空保留密钥、测试与删除确认', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'z-webhook-channels-'));
  const previousPath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(directory, 'db.sqlite');
  const httpFetch = globalThis.fetch;
  const upstream = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0 }));
  const input = { name: '媒体通知', type: 'feishu', webhookUrl: feishu.webhook_url, secret: feishu.secret, enabled: true, remark: 'RSS' };

  let app;
  try {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    let cookie;
    async function request(path, method = 'GET', data, writeHeader = true) {
      const response = await httpFetch(origin + '/api' + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(method !== 'GET' && writeHeader ? { 'X-Webhook-Request': '1' } : {}),
          ...(data ? { 'Content-Type': 'application/json' } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      });
      assert.equal(response.status, 200);
      const setCookie = response.headers.get('Set-Cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response.json();
    }

    assert.equal((await request('/channels')).code, 1401);
    const admin = { username: 'admin', password: 'Test-credentials-139' };
    assert.equal((await request('/setup/admin', 'POST', admin)).code, 200);
    assert.equal((await request('/auth/login', 'POST', admin)).code, 200);
    assert.equal((await request('/channels', 'POST', input, false)).code, 1403);
    assert.equal((await request('/channels', 'POST', { ...input, webhookUrl: 'http://127.0.0.1/hook' })).code, 1400);
    const created = await request('/channels', 'POST', input);
    assert.equal(created.code, 200);
    assert.equal(created.data.hasSecret, true);
    assert.doesNotMatch(JSON.stringify(created.data), /demo-token|test-secret/);
    const id = created.data.id;
    const update = { ...input, name: '媒体告警', webhookUrl: '', secret: '' };
    assert.equal((await request('/channels/' + id, 'PUT', update)).data.hasSecret, true);

    const tested = await request('/channels/' + id + '/test', 'POST', { content: 'RSS 关键词' });
    assert.equal(tested.data.ok, true);
    assert.match(JSON.parse(upstream.mock.calls[0].arguments[1].body).content.text, /RSS 关键词/);
    assert.equal((await request('/channels/' + id, 'PUT', { ...update, enabled: false })).data.enabled, false);
    assert.equal((await request('/channels/' + id + '/test', 'POST', {})).code, 1409);
    assert.equal(upstream.mock.callCount(), 1);
    assert.equal((await request('/channels/' + id, 'PUT', { ...update, clearSecret: true })).data.hasSecret, false);

    const ding = await request('/channels', 'POST', { ...input, name: '钉钉告警', type: 'dingtalk', webhookUrl: dingtalk.webhook_url });
    upstream.mock.mockImplementation(async () => Response.json({ errcode: 0 }));
    assert.equal((await request('/channels/' + ding.data.id + '/test', 'POST', {})).data.ok, true);
    const database = app.get(DataSource);
    assert.equal((await request('/apps', 'POST', { name: '项目', enabled: true, channelIds: [id] })).code, 200);
    const saved = (await request('/channels')).data.find((channel) => channel.id === id);
    assert.equal(saved.projectCount, 1);
    assert.equal((await request('/channels/' + id, 'DELETE')).code, 1409);
    assert.equal((await request('/channels/' + id + '?confirm=true', 'DELETE')).code, 200);
    assert.deepEqual(await database.query('SELECT * FROM app_channels'), []);
    assert.equal((await request('/channels/' + ding.data.id, 'DELETE')).code, 200);
    assert.deepEqual((await request('/channels')).data, []);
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
