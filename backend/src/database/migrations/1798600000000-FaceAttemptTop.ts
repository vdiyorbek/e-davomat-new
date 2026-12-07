import { MigrationInterface, QueryRunner } from 'typeorm';

export class FaceAttemptTop1798600000000 implements MigrationInterface {
  name = 'FaceAttemptTop1798600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Eng o‘xshash nomzodlar (ID, ism-familiya, foiz): natijani tekshirish uchun.
    await queryRunner.query(
      'ALTER TABLE `face_link_attempts` ADD COLUMN `top` text NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `face_link_attempts` DROP COLUMN `top`',
    );
  }
}
