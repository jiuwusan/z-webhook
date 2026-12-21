import type { MigrationInterface, QueryRunner } from 'typeorm';

/** 持久化管理员会话摘要、有效期和已换发状态。 */
export class CreateAdminSessions1797751000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE admin_sessions (
        token_hash TEXT PRIMARY KEY NOT NULL,
        username TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        replaced INTEGER NOT NULL DEFAULT 0 CHECK (replaced IN (0, 1))
      )
    `);
    await queryRunner.query('CREATE INDEX idx_admin_sessions_expiry ON admin_sessions (expires_at)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE admin_sessions');
  }
}
