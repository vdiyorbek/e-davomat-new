import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserPhone1797700000000 implements MigrationInterface {
  name = 'UserPhone1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Telegram botda telefon raqami bo‘yicha xodimni aniqlash uchun: raqam va uning oxirgi 9 raqami (qidiruv kaliti).
    await queryRunner.query(
      'ALTER TABLE `users` ADD COLUMN `phoneNumber` varchar(20) NULL, ADD COLUMN `phoneKey` char(9) NULL, ADD INDEX `IDX_users_phone_key` (`phoneKey`)',
    );
    // Shaxs kartochkasiga bog‘langan foydalanuvchilarga (o‘qituvchi va h.k.) kartochkadagi raqam ko‘chiriladi.
    await queryRunner.query(
      `UPDATE users u
         JOIN user_person_links l ON l.userId = u.id
         JOIN persons p ON p.id = l.personId
          SET u.phoneKey = RIGHT(REGEXP_REPLACE(p.phoneNumber, '[^0-9]', ''), 9),
              u.phoneNumber = CONCAT('+998', RIGHT(REGEXP_REPLACE(p.phoneNumber, '[^0-9]', ''), 9))
        WHERE p.phoneNumber IS NOT NULL
          AND CHAR_LENGTH(REGEXP_REPLACE(p.phoneNumber, '[^0-9]', '')) >= 9`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `users` DROP INDEX `IDX_users_phone_key`, DROP COLUMN `phoneKey`, DROP COLUMN `phoneNumber`',
    );
  }
}
