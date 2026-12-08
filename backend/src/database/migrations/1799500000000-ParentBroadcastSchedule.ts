import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentBroadcastSchedule1799500000000 implements MigrationInterface {
  name = 'ParentBroadcastSchedule1799500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Rejalashtirilgan e’lon: scheduledAt — yuborish vaqti (UTC), queuedAt — qabul qiluvchilar navbatga
    // qo‘yilgan payt. Rejalashtirilganda qabul qiluvchilar yuborish vaqtida aniqlanadi (queuedAt shu paytgacha bo‘sh).
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` ADD COLUMN `scheduledAt` datetime(3) NULL AFTER `createdAt`, ADD COLUMN `queuedAt` datetime(3) NULL AFTER `scheduledAt`',
    );
    // Eski e’lonlar yaratilganda darhol navbatga qo‘yilgan.
    await queryRunner.query(
      'UPDATE `parent_broadcasts` SET `queuedAt` = `createdAt`',
    );
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` ADD KEY `IDX_parent_broadcasts_due` (`queuedAt`, `canceledAt`, `scheduledAt`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` DROP KEY `IDX_parent_broadcasts_due`',
    );
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` DROP COLUMN `queuedAt`, DROP COLUMN `scheduledAt`',
    );
  }
}
