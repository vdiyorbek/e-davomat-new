import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateParentReminders1796900000000 implements MigrationInterface {
  name = 'CreateParentReminders1796900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Obuna eslatmalari: har ota-onaga har bir eslatma faqat bir marta (takror ishga tushirishda ham).
    await queryRunner.query(`
      CREATE TABLE \`parent_reminders\` (
        \`linkId\` int unsigned NOT NULL,
        \`kind\` varchar(16) NOT NULL,
        \`ref\` varchar(16) NOT NULL,
        \`sentAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`linkId\`, \`kind\`, \`ref\`),
        KEY \`IDX_parent_reminders_sent\` (\`sentAt\`),
        CONSTRAINT \`FK_parent_reminders_link\` FOREIGN KEY (\`linkId\`) REFERENCES \`parent_telegram_links\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_reminders`');
  }
}
