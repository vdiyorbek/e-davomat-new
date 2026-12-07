import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTelegramStaffLinks1797400000000 implements MigrationInterface {
  name = 'CreateTelegramStaffLinks1797400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Xodim (sayt foydalanuvchisi) ↔ Telegram hisobi. Bir foydalanuvchi — bitta Telegram, va aksincha.
    await queryRunner.query(`
      CREATE TABLE \`user_telegram_links\` (
        \`id\` int unsigned NOT NULL AUTO_INCREMENT,
        \`userId\` int unsigned NOT NULL,
        \`telegramUserId\` bigint NOT NULL,
        \`telegramUsername\` varchar(64) NULL,
        \`linkedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`lastLoginAt\` datetime(3) NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`UQ_user_telegram_user\` (\`userId\`),
        UNIQUE KEY \`UQ_user_telegram_tg\` (\`telegramUserId\`),
        CONSTRAINT \`FK_user_telegram_user\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
    // Bir martalik ulash kodlari (faqat xesh saqlanadi).
    await queryRunner.query(`
      CREATE TABLE \`telegram_link_codes\` (
        \`id\` int unsigned NOT NULL AUTO_INCREMENT,
        \`userId\` int unsigned NOT NULL,
        \`codeHash\` char(64) NOT NULL,
        \`expiresAt\` datetime(3) NOT NULL,
        \`usedAt\` datetime(3) NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`UQ_telegram_link_code\` (\`codeHash\`),
        KEY \`IDX_telegram_link_user\` (\`userId\`),
        CONSTRAINT \`FK_telegram_link_user\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
    // Kirish kanali: Telegram orqali ochilgan sessiyalarni alohida tugatish uchun.
    await queryRunner.query(
      'ALTER TABLE `auth_sessions` ADD COLUMN `channel` varchar(12) NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `auth_sessions` DROP COLUMN `channel`',
    );
    await queryRunner.query('DROP TABLE `telegram_link_codes`');
    await queryRunner.query('DROP TABLE `user_telegram_links`');
  }
}
