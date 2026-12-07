import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentBroadcastButton1799000000000 implements MigrationInterface {
  name = 'ParentBroadcastButton1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // E’lon tugmasi: {kind: CABINET|URL, url?, labels: {uz, ru, ...}} (ixtiyoriy)
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` ADD COLUMN `button` json NULL AFTER `attachment`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` DROP COLUMN `button`',
    );
  }
}
