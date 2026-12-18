import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import type { NotificationMessage } from '../model/channel.model';
import type { DeliveryMode } from '../model/project.model';
import type { DeliveryChannel, DeliveryProject } from '../model/send-log.model';
import { ApiError } from '../util/api-error';
import { ProjectRateLimit } from './project-rate-limit.service';
import { RecordedDeliveryService } from './recorded-delivery.service';

type AppRoute = { project_id: number; project_code: string; project_name: string; delivery_mode: DeliveryMode }
  & (DeliveryChannel | { id: null });
type Route = { project: DeliveryProject; deliveryMode: DeliveryMode; channels: DeliveryChannel[] };

@Injectable()
export class NotificationService {
  constructor(
    private readonly database: DataSource,
    private readonly limits: ProjectRateLimit,
    private readonly delivery: RecordedDeliveryService,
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
    this.limits.allow(route.project.id);
    sqliteConnection(this.database).prepare('UPDATE apps SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(route.project.id);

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
    const { result } = await this.delivery.send(requestId, channel, message, route.project);
    return { channelId: channel.id, channel: channel.name, type: channel.type, ...result };
  }

  private route(keyHash: string): Route {
    const rows = sqliteConnection(this.database).prepare<[string], AppRoute>(`
      SELECT apps.id AS project_id, apps.code AS project_code, apps.name AS project_name, apps.delivery_mode,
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
      project: { id: app.project_id, code: app.project_code, name: app.project_name },
      deliveryMode: app.delivery_mode,
      channels: rows.filter((row): row is AppRoute & DeliveryChannel => row.id !== null),
    };
  }

}
