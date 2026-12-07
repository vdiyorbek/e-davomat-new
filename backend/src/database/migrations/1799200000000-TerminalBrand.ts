import { MigrationInterface, QueryRunner } from 'typeorm';

export class TerminalBrand1799200000000 implements MigrationInterface {
  name = 'TerminalBrand1799200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "ALTER TABLE `terminals` ADD COLUMN `brand` enum('HIKVISION','FACEAI') NOT NULL DEFAULT 'HIKVISION' AFTER `protocol`",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `terminals` DROP COLUMN `brand`');
  }
}
