import { createHmac } from 'node:crypto';
import type { ChannelType, DeliveryResult, NotificationMessage } from '../model/channel.model';

const labels = { feishu: '飞书', dingtalk: '钉钉' };

/** 构建两种群机器人协议的消息体和签名，URL 参数由 URLSearchParams 编码。 */
export function buildWebhookPayload(
  type: ChannelType, target: URL, message: NotificationMessage, secret: string | null, prefix: string, now = Date.now(),
): Record<string, unknown> {
  const title = message.title?.trim();
  const content = message.content.trim();
  const originalText = title ? `${title}\n${content}` : content;
  const text = prefix && !originalText.startsWith(prefix) ? `${prefix} ${originalText}` : originalText;
  const originalHeading = title || '通知';
  const heading = prefix && !originalHeading.startsWith(prefix) ? `${prefix} ${originalHeading}` : originalHeading;
  if (type === 'feishu') {
    const payload: Record<string, unknown> = message.format === 'markdown'
      ? {
        msg_type: 'interactive',
        card: {
          header: { title: { tag: 'plain_text', content: heading } },
          elements: [{ tag: 'markdown', content }],
        },
      }
      : { msg_type: 'text', content: { text } };
    if (secret) {
      const timestamp = String(Math.floor(now / 1000));
      payload.timestamp = timestamp;
      payload.sign = createHmac('sha256', `${timestamp}\n${secret}`).digest('base64');
    }
    return payload;
  }

  if (secret) {
    const timestamp = String(now);
    const sign = createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64');
    target.searchParams.set('timestamp', timestamp);
    target.searchParams.set('sign', sign);
  }
  return message.format === 'markdown'
    ? { msgtype: 'markdown', markdown: { title: heading, text: title || prefix ? `### ${heading}\n\n${content}` : content } }
    : { msgtype: 'text', text: { content: text } };
}

/** 将上游 JSON 转成可公开的结果，仅保留数字业务码。 */
export function webhookResult(type: ChannelType, body: unknown): DeliveryResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: '上游响应格式无效' };
  const payload = body as Record<string, unknown>;
  const code = type === 'feishu' ? payload.code ?? payload.StatusCode : payload.errcode;
  if (code === 0) return { ok: true };
  return typeof code === 'number' && Number.isSafeInteger(code)
    ? { ok: false, reason: `${labels[type]}返回发送失败（业务码 ${code}）` }
    : { ok: false, reason: `${labels[type]}响应缺少有效业务码` };
}
