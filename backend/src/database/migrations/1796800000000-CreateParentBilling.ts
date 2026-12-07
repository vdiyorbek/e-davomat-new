import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateParentBilling1796800000000 implements MigrationInterface {
  name = 'CreateParentBilling1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Sozlamalar (bitta qator). To'lov tizimi standart holatda O'CHIQ: barcha xabar bepul.
    await queryRunner.query(`
      CREATE TABLE \`parent_billing_config\` (
        \`id\` tinyint unsigned NOT NULL,
        \`enabled\` tinyint NOT NULL DEFAULT 0,
        \`providerTokenEnc\` text NULL,
        \`monthPrice\` int unsigned NOT NULL DEFAULT 5000,
        \`yearPrice\` int unsigned NOT NULL DEFAULT 45000,
        \`freeLimit\` smallint unsigned NOT NULL DEFAULT 20,
        \`supportContact\` varchar(200) NULL,
        \`updatedByUserId\` int unsigned NULL,
        \`updatedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
    await queryRunner.query(
      'INSERT INTO `parent_billing_config` (`id`) VALUES (1)',
    );

    // To'lovlar va obuna davrlari (to'langan to'lov = bitta davr).
    await queryRunner.query(`
      CREATE TABLE \`parent_payments\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`linkId\` int unsigned NOT NULL,
        \`plan\` varchar(8) NOT NULL,
        \`amount\` int unsigned NOT NULL,
        \`status\` varchar(8) NOT NULL DEFAULT 'CREATED',
        \`telegramChargeId\` varchar(128) NULL,
        \`providerChargeId\` varchar(128) NULL,
        \`periodStart\` datetime(3) NULL,
        \`periodEnd\` datetime(3) NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`paidAt\` datetime(3) NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`UQ_parent_payments_charge\` (\`telegramChargeId\`),
        KEY \`IDX_parent_payments_link\` (\`linkId\`, \`status\`, \`periodEnd\`),
        KEY \`IDX_parent_payments_paid\` (\`status\`, \`paidAt\`),
        CONSTRAINT \`FK_parent_payments_link\` FOREIGN KEY (\`linkId\`) REFERENCES \`parent_telegram_links\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);

    // Oylik bepul limit hisobi (har ota-ona va oy uchun).
    await queryRunner.query(`
      CREATE TABLE \`parent_usage\` (
        \`linkId\` int unsigned NOT NULL,
        \`month\` char(7) NOT NULL,
        \`used\` smallint unsigned NOT NULL DEFAULT 0,
        \`noticeAt\` datetime(3) NULL,
        PRIMARY KEY (\`linkId\`, \`month\`),
        CONSTRAINT \`FK_parent_usage_link\` FOREIGN KEY (\`linkId\`) REFERENCES \`parent_telegram_links\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_usage`');
    await queryRunner.query('DROP TABLE `parent_payments`');
    await queryRunner.query('DROP TABLE `parent_billing_config`');
  }
}
