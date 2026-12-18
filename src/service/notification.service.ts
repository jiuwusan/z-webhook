import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import type { ChannelRow, DeliveryResult, NotificationMessage } from '../model/channel.model';
import type { DeliveryMode } from '../model/project.model';
import { ApiError } from '../util/api-error';
import { ProjectRateLimit } from './project-rate-limit.service';
import { WebhookDeliveryService } from './webhook-delivery.service';

type DeliveryChannel = Pick<ChannelRow, 'id' | 'name' | 'type' | 'webhook_url' | 'secret' | 'enabled'> & { priority: number };
type AppRoute = { project_id: number; project_code: string; delivery_mode: DeliveryMode } & (DeliveryChannel | { id: null });
type Route = { projectId: number; code: string; deliveryMode: DeliveryMode; channels: DeliveryChannel[] };

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly database: DataSource,
    private readonly limits: ProjectRateLimit,
    private readonly delivery: WebhookDeliveryService,
  ) {}

  /** 查看当前 Key 的绑定列表，过滤投递凭据。 */
  channels(keyHash: string) {
    const { deliveryMode, channels } = this.route(keyHash);
    return {
      deliveryMode,
      channels: channels.map(({ id, name, type, enabled }, index) => ({
        id, name, type, priority: index + 1, enabled: enabled === 1,
      })),
    };
  }

  /** 为每次通知选定一份渠道配置，并在请求内执行相应的投递模式。 */
  async notify(keyHash: string, message: NotificationMessage) {
    const route = this.route(keyHash);
    this.limits.allow(route.projectId);
    sqliteConnection(this.database).prepare('UPDATE apps SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(route.projectId);

    const requestId = randomUUID();
    const channels = route.channels.filter((channel) => channel.enabled === 1);
    const results = route.deliveryMode === 'all'
      ? await Promise.all(channels.map((channel) => this.attempt(requestId, route, channel, message)))
      : await this.failover(requestId, route, channels, message);
    return { requestId, attempted: results.length, succeeded: results.filter((result) => result.ok).length, results };
  }

  private async failover(requestId: string, route: Route, channels: DeliveryChannel[], message: NotificationMessage) {
    const results = [];
    for (const channel of channels) {
      const result = await this.attempt(requestId, route, channel, message);
      results.push(result);
      if (result.ok) break;
    }
    return results;
  }

  private async attempt(requestId: string, route: Route, channel: DeliveryChannel, message: NotificationMessage) {
    const startedAt = performance.now();
    const result = await this.delivery.send(channel, message);
    this.record(requestId, route, channel, message, result, Math.round(performance.now() - startedAt));
    return { channelId: channel.id, channel: channel.name, type: channel.type, ...result };
  }

  private route(keyHash: string): Route {
    const rows = sqliteConnection(this.database).prepare<[string], AppRoute>(`
      SELECT apps.id AS project_id, apps.code AS project_code, apps.delivery_mode,
        channels.id, channels.name, channels.type, channels.webhook_url, channels.secret, channels.enabled, app_channels.priority
      FROM apps
      LEFT JOIN app_channels ON app_channels.app_id = apps.id
      LEFT JOIN channels ON channels.id = app_channels.channel_id
      WHERE apps.key_hash = ? AND apps.enabled = 1
      ORDER BY app_channels.priority
    `).all(keyHash);
    const app = rows[0];
    if (!app) throw new ApiError(1401, 'API Key 无效或项目已停用');
    return {
      projectId: app.project_id,
      code: app.project_code,
      deliveryMode: app.delivery_mode,
      channels: rows.filter((row): row is AppRoute & DeliveryChannel => row.id !== null),
    };
  }

  private record(
    requestId: string, route: Route, channel: DeliveryChannel, message: NotificationMessage,
    result: DeliveryResult, durationMs: number,
  ): void {
    try {
      // 投递期间允许删除项目或渠道。该情况下保留投递记录，外键写入 NULL。
      sqliteConnection(this.database).prepare(`
        INSERT INTO send_logs (request_id, app_id, channel_id, title, content, format, ok, reason, duration_ms)
        VALUES (?, (SELECT id FROM apps WHERE id = ? AND code = ?),
          (SELECT id FROM channels WHERE id = ? AND webhook_url = ?), ?, ?, ?, ?, ?, ?)
      `).run(
        requestId, route.projectId, route.code, channel.id, channel.webhook_url, message.title ?? null,
        message.content, message.format ?? 'text', Number(result.ok), result.ok ? null : result.reason, durationMs,
      );
    } catch {
      // 外部投递已结束，保留真实结果，避免调用方因记录失败重发消息。
      this.logger.error(`写入投递记录失败，requestId=${requestId}，channelId=${channel.id}`);
    }
  }
}
