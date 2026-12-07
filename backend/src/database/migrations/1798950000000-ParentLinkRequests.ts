import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentLinkRequests1798950000000 implements MigrationInterface {
  name = 'ParentLinkRequests1798950000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Rasm orqali ulashda ikkala ota/ona yozuvi band va raqam mos kelmasa — Bosh administrator tasdig‘i kutiladi.
    await queryRunner.query(`
      CREATE TABLE \`parent_link_requests\` (
        \`id\` int unsigned NOT NULL AUTO_INCREMENT,
        \`personId\` int unsigned NOT NULL,
        \`relation\` varchar(6) NOT NULL,
        \`phoneKey\` varchar(9) NOT NULL,
        \`currentPhone\` varchar(20) NULL,
        \`source\` varchar(10) NOT NULL,
        \`telegramUserId\` bigint NULL,
        \`chatId\` bigint NULL,
        \`status\` varchar(10) NOT NULL DEFAULT 'PENDING',
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`decidedAt\` datetime(3) NULL,
        \`decidedByUserId\` int unsigned NULL,
        \`decidedNote\` varchar(300) NULL,
        PRIMARY KEY (\`id\`),
        KEY \`IDX_parent_link_requests_status\` (\`status\`, \`createdAt\`),
        KEY \`IDX_parent_link_requests_person\` (\`personId\`, \`phoneKey\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_link_requests`');
  }
}
