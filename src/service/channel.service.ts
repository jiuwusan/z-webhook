import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { ChannelInput, ChannelRow } from '../model/channel.model';
import { ApiError } from '../util/api-error';
import { RecordedDeliveryService } from './recorded-delivery.service';

type ChannelWithUsage = ChannelRow & { project_count: number };

function publicChannel(row: ChannelWithUsage) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    webhookMasked: row.type === 'feishu' ? 'open.feishu.cn/…/hook/••••' : 'oapi.dingtalk.com/robot/send?access_token=••••',
    hasSecret: Boolean(row.secret),
    enabled: row.enabled === 1,
    remark: row.remark,
    projectCount: row.project_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

@Injectable()
export class ChannelService {
  constructor(private readonly database: DataSource, private readonly delivery: RecordedDeliveryService) {}

  /** 返回渠道列表与引用数，完整凭据留在服务端。 */
  async list() {
    const channels: ChannelWithUsage[] = await this.database.query(`
      SELECT channels.*, (SELECT COUNT(*) FROM app_channels WHERE channel_id = channels.id) AS project_count
      FROM channels ORDER BY id DESC
    `);
    return channels.map(publicChannel);
  }

  /** 创建一条独立渠道配置。 */
  async create(input: ChannelInput) {
    if (!input.webhookUrl) throw new ApiError(1400, '请填写 Webhook 地址');
    const [row]: ChannelRow[] = await this.database.query(`
      INSERT INTO channels (name, type, webhook_url, secret, enabled, remark) VALUES (?, ?, ?, ?, ?, ?)
      RETURNING *
    `, [input.name, input.type, input.webhookUrl, input.secret ?? null, Number(input.enabled), input.remark]);
    return publicChannel({ ...row, project_count: 0 });
  }

  /** 单条语句更新配置，留空字段沿用数据库中的现值。 */
  async update(id: number, input: ChannelInput) {
    const changeSecret = input.clearSecret || input.secret !== undefined;
    const [row]: ChannelWithUsage[] = await this.database.query(`
      UPDATE channels SET
        name = ?, type = ?, webhook_url = COALESCE(?, webhook_url),
        secret = CASE WHEN ? THEN ? ELSE secret END, enabled = ?, remark = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND (type = ? OR (? IS NOT NULL AND (? OR secret IS NULL)))
      RETURNING *, (SELECT COUNT(*) FROM app_channels WHERE channel_id = channels.id) AS project_count
    `, [
      input.name, input.type, input.webhookUrl ?? null, Number(changeSecret), input.secret ?? null,
      Number(input.enabled), input.remark, id, input.type, input.webhookUrl ?? null, Number(changeSecret),
    ]);
    if (row) return publicChannel(row);
    await this.channel(id);
    throw new ApiError(1400, '更换渠道类型时请填写新地址，并更新或清空原签名密钥');
  }

  /** 检查引用和删除使用同一语句，确认删除后由外键解除项目绑定。 */
  async remove(id: number, confirmed: boolean): Promise<void> {
    const deleted: Array<{ id: number }> = await this.database.query(`
      DELETE FROM channels
      WHERE id = ? AND (? OR NOT EXISTS (SELECT 1 FROM app_channels WHERE channel_id = ?))
      RETURNING id
    `, [id, Number(confirmed), id]);
    if (deleted.length) return;
    await this.channel(id);
    throw new ApiError(1409, '该渠道已被项目使用，请确认解除绑定并删除');
  }

  /** 使用已经保存且启用的渠道发送一条测试通知。 */
  async test(id: number, content: string) {
    const channel = await this.channel(id);
    if (!channel.enabled) throw new ApiError(1409, '请先启用渠道');
    const { result } = await this.delivery.send(randomUUID(), channel, { title: 'Z Webhook 测试通知', content });
    return { ...result, sentAt: new Date().toISOString() };
  }

  private async channel(id: number): Promise<ChannelRow> {
    const [channel]: ChannelRow[] = await this.database.query('SELECT * FROM channels WHERE id = ?', [id]);
    if (!channel) throw new ApiError(1404, '通知渠道不存在');
    return channel;
  }
}
