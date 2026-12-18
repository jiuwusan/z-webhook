import type { Database } from 'better-sqlite3';
import type { DataSource } from 'typeorm';

/** 在同一 SQLite 连接上执行同步事务，防止其他请求插入事务步骤之间。 */
export function sqliteConnection(source: DataSource): Database {
  if (!source.isInitialized || source.options.type !== 'better-sqlite3' || !('databaseConnection' in source.driver)) {
    throw new Error('SQLite 连接不可用');
  }
  return source.driver.databaseConnection as Database;
}
