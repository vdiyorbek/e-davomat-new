import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthSessionDevice1797600000000 implements MigrationInterface {
  name = 'AuthSessionDevice1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // «Faol qurilmalar» ro‘yxati uchun: qaysi brauzer/qurilma va qaysi IP dan kirilgan.
    await queryRunner.query(
      'ALTER TABLE `auth_sessions` ADD COLUMN `userAgent` varchar(255) NULL, ADD COLUMN `ip` varchar(64) NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `auth_sessions` DROP COLUMN `userAgent`, DROP COLUMN `ip`',
    );
  }
}
