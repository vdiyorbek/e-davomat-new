import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Yangi o‘qituvchi/o‘quvchilarni terminalga avtomatik yuklash:
 *  - `terminals.autoPersonSync`          — terminal bo‘yicha yoqish tumbleri (standart: o‘chiq);
 *  - `person_sync_batches.source`        — paketni kim yaratgan (MANUAL / AUTO);
 *  - `person_auto_sync_requests`         — «shu shaxsni yuklab qo‘y» deb qoldirilgan so‘rovlar (outbox);
 *  - `IDX_ps_item_person_terminal`       — shaxs+terminal bo‘yicha tarixni tez topish.
 *
 * Mavjud ma’lumotlarga tegmaydi: barcha eski paketlar `MANUAL` bo‘lib qoladi,
 * barcha terminallarda avto-yuklash o‘chiq turadi.
 */
export class AutoPersonSync1799300000000 implements MigrationInterface {
  name = 'AutoPersonSync1799300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `terminals` ADD COLUMN `autoPersonSync` tinyint NOT NULL DEFAULT 0 AFTER `isActive`',
    );

    await queryRunner.query(
      "ALTER TABLE `person_sync_batches` ADD COLUMN `source` varchar(10) NOT NULL DEFAULT 'MANUAL' AFTER `type`",
    );

    await queryRunner.query(
      'CREATE TABLE `person_auto_sync_requests` (' +
        '`personId` int UNSIGNED NOT NULL, ' +
        "`reason` varchar(10) NOT NULL DEFAULT 'ENSURE', " +
        '`version` int UNSIGNED NOT NULL DEFAULT 1, ' +
        '`createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), ' +
        '`updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), ' +
        'PRIMARY KEY (`personId`), ' +
        'INDEX `IDX_pasr_updated` (`updatedAt`)' +
        ') ENGINE=InnoDB',
    );

    await queryRunner.query(
      'CREATE INDEX `IDX_ps_item_person_terminal` ON `person_sync_batch_items` (`personId`, `terminalId`, `id`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX `IDX_ps_item_person_terminal` ON `person_sync_batch_items`',
    );
    await queryRunner.query('DROP TABLE `person_auto_sync_requests`');
    await queryRunner.query(
      'ALTER TABLE `person_sync_batches` DROP COLUMN `source`',
    );
    await queryRunner.query(
      'ALTER TABLE `terminals` DROP COLUMN `autoPersonSync`',
    );
  }
}
