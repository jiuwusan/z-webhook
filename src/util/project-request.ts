import type { NotificationMessage } from '../model/channel.model';
import type { ProjectInput } from '../model/project.model';
import { ApiError } from './api-error';

/** 校验项目表单，确保选中渠道的顺序完整且无重复。 */
export function readProjectInput(body: unknown): ProjectInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(1400, '项目配置格式无效');
  const { name, code, enabled, remark, deliveryMode = 'failover', channelIds } = body as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80
    || typeof enabled !== 'boolean' || (deliveryMode !== 'failover' && deliveryMode !== 'all')
    || (remark !== undefined && remark !== null && (typeof remark !== 'string' || remark.length > 500))) {
    throw new ApiError(1400, '请填写有效的项目名称、状态与投递模式');
  }
  if (code !== undefined && (typeof code !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(code.trim()))) {
    throw new ApiError(1400, '项目标识格式无效');
  }
  if (!Array.isArray(channelIds) || !channelIds.length
    || channelIds.some((id) => !Number.isSafeInteger(id) || id < 1)
    || new Set(channelIds).size !== channelIds.length) {
    throw new ApiError(1400, '请选择至少一个渠道，且渠道不能重复');
  }
  return {
    name: name.trim(), code: code?.trim(), enabled, deliveryMode, channelIds,
    remark: typeof remark === 'string' ? remark.trim() || null : null,
  };
}

/** 对外只允许消息字段，所有路由选项均由 Key 的配置决定。 */
export function readNotification(body: unknown, hasQuery: boolean): NotificationMessage {
  if (hasQuery || !body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'title' && key !== 'content' && key !== 'format')) {
    throw new ApiError(1400, '通知请求只允许 title、content 和 format 字段');
  }
  const { title, content, format = 'text' } = body as Record<string, unknown>;
  const trimmedTitle = typeof title === 'string' ? title.trim() : undefined;
  if (typeof content !== 'string' || !content.trim() || Array.from(content.trim()).length > 4000
    || (title !== undefined && (trimmedTitle === undefined || Array.from(trimmedTitle).length > 200))
    || (format !== 'text' && format !== 'markdown')) {
    throw new ApiError(1400, '请填写 1–4000 字的正文、最长 200 字的可选标题及有效的消息格式');
  }
  return { title: trimmedTitle || undefined, content: content.trim(), format };
}
