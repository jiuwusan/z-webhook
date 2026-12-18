import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExtendSendLogs1797663600000 implements MigrationInterface {
  /** 保存投递时的名称和重发来源，保留已有投递记录。 */
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE send_logs ADD COLUMN app_name TEXT');
    await queryRunner.query('ALTER TABLE send_logs ADD COLUMN channel_name TEXT');
    await queryRunner.query('ALTER TABLE send_logs ADD COLUMN retry_of INTEGER REFERENCES send_logs (id) ON DELETE SET NULL');
    await queryRunner.query(`
      UPDATE send_logs SET
        app_name = (SELECT name FROM apps WHERE id = send_logs.app_id),
        channel_name = (SELECT name FROM channels WHERE id = send_logs.channel_id)
    `);
    await queryRunner.query('CREATE INDEX send_logs_app_time_idx ON send_logs (app_id, created_at)');
    await queryRunner.query('CREATE INDEX send_logs_channel_time_idx ON send_logs (channel_id, created_at)');
    await queryRunner.query('CREATE INDEX send_logs_result_time_idx ON send_logs (ok, created_at)');
    await queryRunner.query('CREATE INDEX send_logs_retry_of_idx ON send_logs (retry_of)');
  }

  /** 撤销第五步扩展，保留原有日志字段与记录。 */
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX send_logs_retry_of_idx');
    await queryRunner.query('DROP INDEX send_logs_result_time_idx');
    await queryRunner.query('DROP INDEX send_logs_channel_time_idx');
    await queryRunner.query('DROP INDEX send_logs_app_time_idx');
    await queryRunner.query('ALTER TABLE send_logs DROP COLUMN retry_of');
    await queryRunner.query('ALTER TABLE send_logs DROP COLUMN channel_name');
    await queryRunner.query('ALTER TABLE send_logs DROP COLUMN app_name');
  }
}
