import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import type { NotificationMessage } from '../model/channel.model';
import type { DeliveryChannel, LogFilter } from '../model/send-log.model';
import { ApiError } from '../util/api-error';
import { sqliteTimestamp } from '../util/log-request';
import { RecordedDeliveryService } from './recorded-delivery.service';
import { SettingsService } from './settings.service';

type SummaryRow = {
  id: number;
  request_id: string;
  app_id: number | null;
  app_name: string | null;
  channel_id: number | null;
  channel_name: string | null;
  channel_enabled: number | null;
  title: string | null;
  ok: number;
  duration_ms: number;
  created_at: string;
};
type DetailRow = SummaryRow & { content: string; format: NonNullable<NotificationMessage['format']>; reason: string | null; retry_of: number | null };

const summaryColumns = `
  l.id, l.request_id, l.app_id, l.app_name, l.channel_id, l.channel_name,
  l.title, l.ok, l.duration_ms, l.created_at, c.enabled AS channel_enabled
`;
const joinedLogs = 'FROM send_logs l LEFT JOIN channels c ON c.id = l.channel_id';
const latestFirst = 'ORDER BY l.created_at DESC, l.id DESC';

function publicSummary(row: SummaryRow) {
  return {
    id: row.id, requestId: row.request_id, projectId: row.app_id, projectName: row.app_name,
    channelId: row.channel_id, channelName: row.channel_name, title: row.title, ok: row.ok === 1,
    durationMs: row.duration_ms, createdAt: row.created_at.replace(' ', 'T') + 'Z',
    canResend: row.ok === 0 && row.channel_enabled === 1,
  };
}

@Injectable()
export class SendLogService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SendLogService.name);
  private readonly resending = new Set<number>();
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    private readonly database: DataSource,
    private readonly settings: SettingsService,
    private readonly delivery: RecordedDeliveryService,
  ) {}

  /** 启动时清理一次，之后每小时读取当前设置并清理。 */
  onApplicationBootstrap(): void {
    const cleanup = () => {
      try {
        this.removeExpired();
      } catch {
        this.logger.error('清理过期发送记录失败');
      }
    };
    cleanup();
    this.cleanupTimer = setInterval(cleanup, 60 * 60 * 1000).unref();
  }

  /** 关闭服务时移除清理定时器。 */
  onModuleDestroy(): void {
    clearInterval(this.cleanupTimer);
  }

  /** 按项目、渠道、结果及起止时间分页查询。 */
  list(filter: LogFilter) {
    const db = sqliteConnection(this.database);
    const clauses: string[] = [];
    const values: Array<string | number> = [];
    if (filter.projectId !== undefined) { clauses.push('l.app_id = ?'); values.push(filter.projectId); }
    if (filter.channelId !== undefined) { clauses.push('l.channel_id = ?'); values.push(filter.channelId); }
    if (filter.result) { clauses.push('l.ok = ?'); values.push(Number(filter.result === 'success')); }
    if (filter.from) { clauses.push('l.created_at >= ?'); values.push(filter.from); }
    if (filter.to) { clauses.push('l.created_at < ?'); values.push(filter.to); }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    const total = db.prepare<Array<string | number>, { count: number }>(
      `SELECT COUNT(*) AS count FROM send_logs l ${where}`,
    ).get(...values)!.count;
    const rows = db.prepare<Array<string | number>, SummaryRow>(
      `SELECT ${summaryColumns} ${joinedLogs} ${where} ${latestFirst} LIMIT ? OFFSET ?`,
    ).all(...values, filter.pageSize, (filter.page - 1) * filter.pageSize);
    return { items: rows.map(publicSummary), total, page: filter.page, pageSize: filter.pageSize };
  }

  /** 返回原始消息内容、投递失败原因与重发来源。 */
  detail(id: number) {
    const row = this.log(id);
    return {
      ...publicSummary(row), content: row.content, format: row.format, reason: row.reason, retryOf: row.retry_of,
    };
  }

  /** 重发单条失败投递，使用原渠道的当前配置并写入独立记录。 */
  async resend(id: number, expectedRequestId?: string) {
    if (this.resending.has(id)) throw new ApiError(1409, '该记录正在重发');
    const row = this.log(id);
    if (expectedRequestId !== undefined && row.request_id !== expectedRequestId) {
      throw new ApiError(1409, '发送记录已变化，请刷新后重试');
    }
    if (row.ok === 1) throw new ApiError(1409, '只能重发失败记录');
    const db = sqliteConnection(this.database);
    const channel = db.prepare<[number | null], DeliveryChannel>(
      'SELECT id, name, type, webhook_url, secret, enabled FROM channels WHERE id = ?',
    ).get(row.channel_id);
    if (!channel?.enabled) throw new ApiError(1409, '原渠道已停用或删除，无法重发');
    const project = db.prepare<[number | null], { id: number; code: string; name: string }>(
      'SELECT id, code, name FROM apps WHERE id = ?',
    ).get(row.app_id);
    const requestId = randomUUID();
    this.resending.add(id);
    try {
      const sent = await this.delivery.send(
        requestId, channel, { title: row.title ?? undefined, content: row.content, format: row.format },
        { id: project?.id ?? null, code: project?.code ?? null, name: row.app_name ?? project?.name ?? null },
        { id, requestId: row.request_id },
      );
      return { ...sent.result, requestId, logId: sent.logId };
    } finally {
      this.resending.delete(id);
    }
  }

  /** 用部署时区的自然日汇总实际投递次数与成功率。 */
  overview(now = new Date()) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const db = sqliteConnection(this.database);
    const stats = db.prepare<[string, string], {
      attempted: number; succeeded: number; channels: number; projects: number;
    }>(`
      SELECT COUNT(*) AS attempted, COALESCE(SUM(ok), 0) AS succeeded,
        (SELECT COUNT(*) FROM channels) AS channels, (SELECT COUNT(*) FROM apps) AS projects
      FROM send_logs WHERE created_at >= ? AND created_at < ?
    `).get(sqliteTimestamp(start), sqliteTimestamp(end))!;
    const recentFailures = db.prepare<[], SummaryRow>(`
      SELECT ${summaryColumns} ${joinedLogs} WHERE l.ok = 0 ${latestFirst} LIMIT 10
    `).all().map(publicSummary);
    return {
      ...stats,
      successRate: stats.attempted ? stats.succeeded / stats.attempted : null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      recentFailures,
    };
  }

  /** 保留期边界及其之后的记录继续保留。 */
  removeExpired(now = new Date()): number {
    const { retentionDays } = this.settings.read();
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    return sqliteConnection(this.database).prepare('DELETE FROM send_logs WHERE created_at < ?')
      .run(sqliteTimestamp(cutoff)).changes;
  }

  private log(id: number): DetailRow {
    const row = sqliteConnection(this.database).prepare<[number], DetailRow>(`
      SELECT ${summaryColumns}, l.content, l.format, l.reason, l.retry_of ${joinedLogs} WHERE l.id = ?
    `).get(id);
    if (!row) throw new ApiError(1404, '发送记录不存在');
    return row;
  }
}
