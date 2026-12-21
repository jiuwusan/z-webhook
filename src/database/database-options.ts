import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import { InitializeSchema1797577200000 } from '../model/migrations/1797577200000_initialize_schema';
import { ExtendSendLogs1797663600000 } from '../model/migrations/1797663600000_extend_send_logs';
import { StoreAppKeyCiphertext1797750000000 } from '../model/migrations/1797750000000_store_app_key_ciphertext';
import { CreateAdminSessions1797751000000 } from '../model/migrations/1797751000000_create_admin_sessions';

/** 准备数据库目录，并通过显式迁移管理 SQLite 结构。 */
export function databaseOptions(path = process.env.DATABASE_PATH ?? 'data/z-webhook.sqlite'): DataSourceOptions {
  if (!path.trim()) {
    throw new Error('DATABASE_PATH 必须是有效的文件路径');
  }

  const database = resolve(path);
  mkdirSync(dirname(database), { recursive: true });

  return {
    type: 'better-sqlite3',
    database,
    enableWAL: true,
    migrations: [
      InitializeSchema1797577200000, ExtendSendLogs1797663600000, StoreAppKeyCiphertext1797750000000,
      CreateAdminSessions1797751000000,
    ],
    migrationsRun: true,
    synchronize: false,
  };
}
