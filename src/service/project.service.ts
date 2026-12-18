import { Injectable } from '@nestjs/common';
import type { Database } from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import type { DeliveryMode, ProjectInput, ProjectRoute } from '../model/project.model';
import { ApiError } from '../util/api-error';
import { issueAppKey } from '../util/app-key';
import { decryptAppKey, encryptAppKey } from '../util/app-key-storage';
import { ProjectRateLimit } from './project-rate-limit.service';

type ProjectRow = {
  id: number;
  name: string;
  code: string;
  enabled: number;
  remark: string | null;
  delivery_mode: DeliveryMode;
  key_prefix: string;
  last_used_at: string | null;
  channels: string;
};

const projectSummary = `
  SELECT apps.id, apps.name, apps.code, apps.enabled, apps.remark, apps.delivery_mode,
    apps.key_prefix, apps.last_used_at, (
      SELECT json_group_array(json_object(
        'id', channels.id, 'name', channels.name, 'type', channels.type,
        'enabled', channels.enabled, 'priority', app_channels.priority
      ) ORDER BY app_channels.priority)
      FROM app_channels JOIN channels ON channels.id = app_channels.channel_id
      WHERE app_channels.app_id = apps.id
    ) AS channels
  FROM apps
`;

function publicProject(row: ProjectRow) {
  const channels = JSON.parse(row.channels) as (Omit<ProjectRoute, 'enabled'> & { enabled: number })[];
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    enabled: row.enabled === 1,
    remark: row.remark,
    deliveryMode: row.delivery_mode,
    keyPrefix: row.key_prefix,
    lastUsedAt: row.last_used_at,
    channels: channels.map((channel, index) => ({ ...channel, priority: index + 1, enabled: channel.enabled === 1 })),
  };
}

/** 在同一事务中校验并写入有序渠道绑定。 */
function replaceRoutes(db: Database, id: number, channelIds: number[]): void {
  const ids = JSON.stringify(channelIds);
  const selected = db.prepare<[string], { count: number }>(
    'SELECT COUNT(*) AS count FROM channels JOIN json_each(?) ids ON ids.value = channels.id',
  ).get(ids);
  if (selected?.count !== channelIds.length) throw new ApiError(1400, '所选渠道已不存在，请刷新后重试');
  db.prepare('DELETE FROM app_channels WHERE app_id = ?').run(id);
  db.prepare(`
    INSERT INTO app_channels (app_id, channel_id, priority)
    SELECT ?, value, key + 1 FROM json_each(?)
  `).run(id, ids);
}

@Injectable()
export class ProjectService {
  constructor(private readonly database: DataSource, private readonly limits: ProjectRateLimit) {}

  /** 列出项目与当前渠道配置，Key 只显示前缀。 */
  list() {
    return sqliteConnection(this.database).prepare<[], ProjectRow>(projectSummary + ' ORDER BY apps.id DESC')
      .all().map(publicProject);
  }

  /** 原子创建项目、绑定渠道并签发一枚 Key。 */
  create(input: ProjectInput) {
    const db = sqliteConnection(this.database);
    const code = input.code ?? randomUUID();
    const { apiKey, keyHash, keyPrefix } = issueAppKey();
    return db.transaction(() => {
      const encrypted = encryptAppKey(db, apiKey, keyHash);
      const row = db.prepare<unknown[], { id: number }>(`
        INSERT INTO apps (name, code, key_hash, key_prefix, key_ciphertext, delivery_mode, enabled, remark)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO NOTHING RETURNING id
      `).get(input.name, code, keyHash, keyPrefix, encrypted, input.deliveryMode, Number(input.enabled), input.remark);
      if (!row) throw new ApiError(1409, '项目标识已存在');
      replaceRoutes(db, row.id, input.channelIds);
      return { ...this.read(db, row.id), apiKey };
    }).immediate();
  }

  /** 更新项目和全部绑定，现有 Key 继续有效。 */
  update(id: number, input: ProjectInput) {
    const db = sqliteConnection(this.database);
    return db.transaction(() => {
      if (input.code !== undefined) {
        const duplicate = db.prepare('SELECT id FROM apps WHERE code = ? AND id <> ?').get(input.code, id);
        if (duplicate) throw new ApiError(1409, '项目标识已存在');
      }
      const updated = db.prepare(`
        UPDATE apps SET name = ?, code = COALESCE(?, code), delivery_mode = ?, enabled = ?, remark = ? WHERE id = ?
      `).run(input.name, input.code ?? null, input.deliveryMode, Number(input.enabled), input.remark, id);
      if (!updated.changes) throw new ApiError(1404, '接入项目不存在');
      replaceRoutes(db, id, input.channelIds);
      return this.read(db, id);
    }).immediate();
  }

  /** 解密指定项目的当前 Key。 */
  revealKey(id: number): { apiKey: string } {
    const db = sqliteConnection(this.database);
    const row = db.prepare<[number], { key_hash: string; key_ciphertext: Buffer }>(
      'SELECT key_hash, key_ciphertext FROM apps WHERE id = ?',
    ).get(id);
    if (!row) throw new ApiError(1404, '接入项目不存在');
    return { apiKey: decryptAppKey(db, row.key_ciphertext, row.key_hash) };
  }

  /** 同时更换 Key 的哈希和密文，旧 Key 随写入立即失效。 */
  resetKey(id: number) {
    const db = sqliteConnection(this.database);
    const { apiKey, keyHash, keyPrefix } = issueAppKey();
    return db.transaction(() => {
      if (!db.prepare('SELECT id FROM apps WHERE id = ?').get(id)) throw new ApiError(1404, '接入项目不存在');
      const encrypted = encryptAppKey(db, apiKey, keyHash);
      db.prepare('UPDATE apps SET key_hash = ?, key_prefix = ?, key_ciphertext = ? WHERE id = ?')
        .run(keyHash, keyPrefix, encrypted, id);
      return { apiKey, keyPrefix };
    }).immediate();
  }

  /** 删除后由外键清理渠道绑定，随后释放项目内存额度。 */
  remove(id: number): void {
    const removed = sqliteConnection(this.database).prepare('DELETE FROM apps WHERE id = ?').run(id);
    if (!removed.changes) throw new ApiError(1404, '接入项目不存在');
    this.limits.remove(id);
  }

  private read(db: Database, id: number) {
    const row = db.prepare<[number], ProjectRow>(projectSummary + ' WHERE apps.id = ?').get(id);
    if (!row) throw new ApiError(1404, '接入项目不存在');
    return publicProject(row);
  }
}
