import type { LogFilter } from '../model/send-log.model';
import { ApiError } from './api-error';

/** 按 SQLite CURRENT_TIMESTAMP 的 UTC 格式序列化日期。 */
export function sqliteTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** 读取正整数路由标识或分页参数。 */
export function positiveInteger(raw: unknown, label: string): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1) {
    throw new ApiError(1400, `${label}必须是正整数`);
  }
  return Number(raw);
}

function readDate(raw: unknown): string | undefined {
  if (raw === undefined) return;
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.000)?Z$/.test(raw)) {
    throw new ApiError(1400, '时间须使用精确到秒的 UTC ISO 格式');
  }
  const date = new Date(raw);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 19) !== raw.slice(0, 19)) {
    throw new ApiError(1400, '日期或时间无效');
  }
  return sqliteTimestamp(date);
}

/** 将查询参数转换成可参数化的日志筛选条件。 */
export function readLogFilter(query: Record<string, unknown>): LogFilter {
  const { projectId, channelId, result } = query;
  const from = readDate(query.from);
  const to = readDate(query.to);
  const page = positiveInteger(query.page ?? '1', '页码');
  const pageSize = positiveInteger(query.pageSize ?? '20', '每页条数');
  if (pageSize > 100 || !Number.isSafeInteger((page - 1) * pageSize)) throw new ApiError(1400, '分页参数超出范围');
  if (result !== undefined && result !== 'success' && result !== 'failure') throw new ApiError(1400, '投递结果参数无效');
  if (from && to && from >= to) throw new ApiError(1400, '结束时间须晚于开始时间');
  return {
    projectId: projectId === undefined ? undefined : positiveInteger(projectId, '项目 ID'),
    channelId: channelId === undefined ? undefined : positiveInteger(channelId, '渠道 ID'),
    result, from, to, page, pageSize,
  };
}
