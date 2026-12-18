import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import { ApiError } from '../util/api-error';

const settingsName = 'notification.settings';
const defaults = { retentionDays: 30, requestsPerMinute: 60 };

/** 校验保留天数与项目额度，供写入和读取共用。 */
function readValues(input: unknown): typeof defaults {
  const { retentionDays, requestsPerMinute } = (input ?? {}) as Partial<typeof defaults>;
  if (typeof retentionDays !== 'number' || !Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 180
    || typeof requestsPerMinute !== 'number' || !Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1) {
    throw new ApiError(1400, '记录保留天数须为 7–180，每项目每分钟限流须为正整数');
  }
  return { retentionDays, requestsPerMinute };
}

@Injectable()
export class SettingsService {
  constructor(private readonly database: DataSource) {}

  /** 只读取通知设置，管理员凭据通过独立流程维护。 */
  read() {
    const row = sqliteConnection(this.database).prepare<[string], { value: string }>(
      'SELECT value FROM system_configs WHERE name = ?',
    ).get(settingsName);
    return row ? readValues(JSON.parse(row.value)) : { ...defaults };
  }

  /** 保存通知设置，下一次通知及下一轮清理将读取新值。 */
  update(input: unknown) {
    const settings = readValues(input);
    sqliteConnection(this.database).prepare(`
      INSERT INTO system_configs (name, value) VALUES (?, ?)
      ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
    `).run(settingsName, JSON.stringify(settings));
    return settings;
  }
}
