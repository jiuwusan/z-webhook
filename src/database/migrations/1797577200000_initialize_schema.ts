import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitializeSchema1797577200000 implements MigrationInterface {
  /** 初始化系统配置、通知渠道、项目投递配置和发送记录。 */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE system_configs (
        name TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await queryRunner.query(`
      CREATE TABLE channels (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('feishu', 'dingtalk')),
        webhook_url TEXT NOT NULL,
        secret TEXT,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        remark TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await queryRunner.query(`
      CREATE TABLE apps (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        delivery_mode TEXT NOT NULL DEFAULT 'failover' CHECK (delivery_mode IN ('failover', 'all')),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        remark TEXT,
        last_used_at TEXT
      )
    `);
    await queryRunner.query(`
      CREATE TABLE app_channels (
        app_id INTEGER NOT NULL REFERENCES apps (id) ON DELETE CASCADE,
        channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
        priority INTEGER NOT NULL CHECK (priority >= 1),
        PRIMARY KEY (app_id, channel_id),
        UNIQUE (app_id, priority)
      )
    `);
    await queryRunner.query('CREATE INDEX app_channels_channel_id_idx ON app_channels (channel_id)');
    await queryRunner.query(`
      CREATE TABLE send_logs (
        id INTEGER PRIMARY KEY,
        request_id TEXT NOT NULL,
        app_id INTEGER REFERENCES apps (id) ON DELETE SET NULL,
        channel_id INTEGER REFERENCES channels (id) ON DELETE SET NULL,
        title TEXT,
        content TEXT NOT NULL,
        format TEXT NOT NULL CHECK (format IN ('text', 'markdown')),
        ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
        reason TEXT,
        duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await queryRunner.query('CREATE INDEX send_logs_created_at_idx ON send_logs (created_at)');
  }

  /** 按外键依赖顺序撤销初始结构。 */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE send_logs');
    await queryRunner.query('DROP TABLE app_channels');
    await queryRunner.query('DROP TABLE apps');
    await queryRunner.query('DROP TABLE channels');
    await queryRunner.query('DROP TABLE system_configs');
  }
}
