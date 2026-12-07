import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentBroadcastProtect1799100000000 implements MigrationInterface {
  name = 'ParentBroadcastProtect1799100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1 = forward va nusxa olish taqiqlangan (Telegram protect_content). Sukut: yoqilgan.
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` ADD COLUMN `protectContent` tinyint NOT NULL DEFAULT 1 AFTER `button`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` DROP COLUMN `protectContent`',
    );
  }
}
