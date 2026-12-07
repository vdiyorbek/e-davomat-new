import { MigrationInterface, QueryRunner } from 'typeorm';

export class TelegramNotifyPrefs1797500000000 implements MigrationInterface {
  name = 'TelegramNotifyPrefs1797500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Xodimning Telegramdagi bildirishnoma tili va yoqilgan/o‘chirilgani.
    await queryRunner.query(
      "ALTER TABLE `user_telegram_links` ADD COLUMN `language` varchar(5) NOT NULL DEFAULT 'uz', ADD COLUMN `notifyEnabled` tinyint(1) NOT NULL DEFAULT 1",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `user_telegram_links` DROP COLUMN `language`, DROP COLUMN `notifyEnabled`',
    );
  }
}
