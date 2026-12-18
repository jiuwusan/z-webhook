import type { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreAppKeyCiphertext1797750000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE apps ADD COLUMN key_ciphertext BLOB NOT NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE apps DROP COLUMN key_ciphertext');
  }
}
