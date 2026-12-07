import { MigrationInterface, QueryRunner } from 'typeorm';

export class ExcuseParentSubmission1798200000000 implements MigrationInterface {
  name = 'ExcuseParentSubmission1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ota-ona (Telegram Mini App) yuborgan ariza: yuklovchi — xodim emas, ota-ona ulanishi.
    await queryRunner.query(
      'ALTER TABLE `attendance_excuses` MODIFY `uploadedByUserId` int UNSIGNED NULL',
    );
    await queryRunner.query(
      'ALTER TABLE `attendance_excuses` ADD COLUMN `submittedByLinkId` int UNSIGNED NULL AFTER `uploadedByUserId`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DELETE FROM `attendance_excuses` WHERE `uploadedByUserId` IS NULL',
    );
    await queryRunner.query(
      'ALTER TABLE `attendance_excuses` DROP COLUMN `submittedByLinkId`',
    );
    await queryRunner.query(
      'ALTER TABLE `attendance_excuses` MODIFY `uploadedByUserId` int UNSIGNED NOT NULL',
    );
  }
}
