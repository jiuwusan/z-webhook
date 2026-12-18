import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { performance } from 'node:perf_hooks';
import { sqliteConnection } from '../database/sqlite-connection';
import type { NotificationMessage } from '../model/channel.model';
import type { DeliveryChannel, RetrySource } from '../model/send-log.model';
import { WebhookDeliveryService } from './webhook-delivery.service';

@Injectable()
export class RecordedDeliveryService {
  private readonly logger = new Logger(RecordedDeliveryService.name);

  constructor(private readonly database: DataSource, private readonly delivery: WebhookDeliveryService) {}

  /** 投递一次并记录结果，通知、渠道测试和手动重发使用同一条写入路径。 */
  async send(
    requestId: string, channel: DeliveryChannel, message: NotificationMessage,
    project?: { id: number | null; code: string | null; name: string | null }, source?: RetrySource,
  ) {
    const startedAt = performance.now();
    const result = await this.delivery.send(channel, message);
    const durationMs = Math.round(performance.now() - startedAt);
    let logId: number | null = null;
    try {
      const row = sqliteConnection(this.database).prepare<unknown[], { id: number }>(`
        INSERT INTO send_logs (request_id, app_id, channel_id, title, content, format, ok, reason,
          duration_ms, app_name, channel_name, retry_of)
        VALUES (?, (SELECT id FROM apps WHERE id = ? AND code = ?),
          (SELECT id FROM channels WHERE id = ? AND webhook_url = ?), ?, ?, ?, ?, ?, ?, ?, ?,
          (SELECT id FROM send_logs WHERE id = ? AND request_id = ?))
        RETURNING id
      `).get(
        requestId, project?.id ?? null, project?.code ?? null, channel.id, channel.webhook_url,
        message.title ?? null, message.content, message.format ?? 'text', Number(result.ok),
        result.ok ? null : result.reason, durationMs, project?.name ?? null, channel.name,
        source?.id ?? null, source?.requestId ?? null,
      );
      logId = row?.id ?? null;
    } catch {
      // 上游已经处理请求。保留真实投递结果，避免调用方误重发。
      this.logger.error(`写入投递记录失败，requestId=${requestId}，channelId=${channel.id}`);
    }
    return { result, logId, durationMs };
  }
}
