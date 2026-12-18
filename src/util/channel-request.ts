import type { ChannelInput, ChannelType } from '../model/channel.model';
import { ApiError } from './api-error';

/** 只接受对应厂商的 HTTPS 群机器人端点。 */
export function webhookTarget(type: ChannelType, value: string): URL {
  const url = URL.parse(value);
  const expectedOrigin = type === 'feishu' ? 'https://open.feishu.cn' : 'https://oapi.dingtalk.com';
  if (!url || url.origin !== expectedOrigin || url.username || url.password || url.hash
    || value.length > 2048 || /[\s\\#]/u.test(value)) {
    throw new ApiError(1400, '请填写对应厂商提供的 HTTPS 群机器人 Webhook 地址');
  }
  if (type === 'feishu') {
    if (!/^\/open-apis\/bot\/v2\/hook\/[a-z0-9_-]+$/i.test(url.pathname) || url.search) {
      throw new ApiError(1400, '飞书 Webhook 地址格式无效');
    }
  } else {
    const [key, token] = url.searchParams.entries().next().value ?? [];
    if (url.pathname !== '/robot/send' || url.searchParams.size !== 1
      || key !== 'access_token' || !token || !/^[a-z0-9_-]+$/i.test(token)) {
      throw new ApiError(1400, '钉钉 Webhook 地址格式无效');
    }
  }
  return url;
}

/** 读取新增或编辑表单，空密钥表示保留，显式清空由独立开关处理。 */
export function readChannelInput(body: unknown): ChannelInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(1400, '渠道配置格式无效');
  const { name, type, webhookUrl, secret, clearSecret, enabled, remark } = body as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80
    || (type !== 'feishu' && type !== 'dingtalk') || typeof enabled !== 'boolean'
    || (remark !== undefined && remark !== null && (typeof remark !== 'string' || remark.length > 500))) {
    throw new ApiError(1400, '请填写有效的渠道名称、类型、状态和备注');
  }
  if ((secret !== undefined && (typeof secret !== 'string' || secret.length > 1024 || /[^ -~]/u.test(secret)))
    || (clearSecret !== undefined && typeof clearSecret !== 'boolean')
    || (clearSecret && typeof secret === 'string' && secret.trim())) {
    throw new ApiError(1400, '请输入有效的签名密钥，或选择清空密钥');
  }
  if (webhookUrl !== undefined && typeof webhookUrl !== 'string') throw new ApiError(1400, 'Webhook 地址格式无效');
  const url = webhookUrl?.trim();
  return {
    name: name.trim(),
    type,
    webhookUrl: url ? webhookTarget(type, url).href : undefined,
    secret: typeof secret === 'string' ? secret.trim() || undefined : undefined,
    clearSecret: clearSecret === true,
    enabled,
    remark: typeof remark === 'string' ? remark.trim() || null : null,
  };
}
