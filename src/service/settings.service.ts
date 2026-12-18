import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { sqliteConnection } from '../database/sqlite-connection';
import { ApiError } from '../util/api-error';

const settingsName = 'notification.settings';
const defaults = { retentionDays: 30, requestsPerMinute: 60, messagePrefix: '【Z Webhook】' };

/** 校验通知设置，存量配置缺少前缀时使用默认值。 */
function readValues(input: unknown, fallbackPrefix = defaults.messagePrefix): typeof defaults {
  const { retentionDays, requestsPerMinute, messagePrefix = fallbackPrefix } = (input ?? {}) as Partial<typeof defaults>;
  if (typeof retentionDays !== 'number' || !Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 180
    || typeof requestsPerMinute !== 'number' || !Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1) {
    throw new ApiError(1400, '记录保留天数须为 7–180，每项目每分钟限流须为正整数');
  }
  if (typeof messagePrefix !== 'string' || messagePrefix.length > 64 || /[\r\n\u2028\u2029]/u.test(messagePrefix)) {
    throw new ApiError(1400, '消息前缀须为不超过 64 个字符的单行文本');
  }
  return { retentionDays, requestsPerMinute, messagePrefix: messagePrefix.trim() };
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
    const settings = readValues(input, this.read().messagePrefix);
    sqliteConnection(this.database).prepare(`
      INSERT INTO system_configs (name, value) VALUES (?, ?)
      ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
    `).run(settingsName, JSON.stringify(settings));
    return settings;
  }
}
