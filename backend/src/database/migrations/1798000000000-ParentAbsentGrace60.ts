import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentAbsentGrace601798000000000 implements MigrationInterface {
  name = 'ParentAbsentGrace601798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // «Kelmadi» xabari: smena boshlanganidan 1 soat o‘tgach (standart 30 → 60). Qo‘lda o‘zgartirilgan maktablarga tegilmaydi.
    await queryRunner.query(
      'ALTER TABLE `parent_notification_schools` ALTER COLUMN `graceMinutes` SET DEFAULT 60',
    );
    await queryRunner.query(
      'UPDATE `parent_notification_schools` SET `graceMinutes` = 60 WHERE `graceMinutes` = 30',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_notification_schools` ALTER COLUMN `graceMinutes` SET DEFAULT 30',
    );
  }
}
