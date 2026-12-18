import { Injectable } from '@nestjs/common';
import type { ChannelRow, DeliveryResult, NotificationMessage } from '../model/channel.model';
import { webhookTarget } from '../util/channel-request';
import { buildWebhookPayload, webhookResult } from '../util/webhook-message';
import { SettingsService } from './settings.service';

const timeoutMs = 10_000;
const maxResponseBytes = 16_384;

/** 读取有限长度的响应，超限时取消剩余传输。 */
async function readJson(response: Response): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let body = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(body + decoder.decode()) as unknown;
    length += value.byteLength;
    if (length > maxResponseBytes) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
}

@Injectable()
export class WebhookDeliveryService {
  constructor(private readonly settings: SettingsService) {}

  /** 以固定超时发送单条消息，响应和异常均经过脱敏。 */
  async send(channel: Pick<ChannelRow, 'type' | 'webhook_url' | 'secret'>, message: NotificationMessage): Promise<DeliveryResult> {
    let target: URL;
    try {
      target = webhookTarget(channel.type, channel.webhook_url);
    } catch {
      return { ok: false, reason: 'Webhook 地址格式无效' };
    }

    const { messagePrefix } = this.settings.read();
    const body = buildWebhookPayload(channel.type, target, message, channel.secret, messagePrefix);
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return { ok: false, reason: `上游返回 HTTP ${response.status}` };
      }
      return webhookResult(channel.type, await readJson(response));
    } catch (error) {
      if (signal.aborted) return { ok: false, reason: 'Webhook 请求超时' };
      if (error instanceof SyntaxError) return { ok: false, reason: '上游响应不是有效的 JSON' };
      return { ok: false, reason: '无法连接 Webhook 或读取响应' };
    }
  }
}
