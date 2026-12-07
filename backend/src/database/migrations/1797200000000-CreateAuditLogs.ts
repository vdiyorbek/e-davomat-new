import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuditLogs1797200000000 implements MigrationInterface {
  name = 'CreateAuditLogs1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Muhim harakatlar jurnali: kim, qachon, nimani o'zgartirdi (parol/token kabi sirlar yozilmaydi).
    await queryRunner.query(`
      CREATE TABLE \`audit_logs\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`userId\` int unsigned NULL,
        \`userLogin\` varchar(50) NULL,
        \`userRole\` varchar(24) NULL,
        \`action\` varchar(64) NOT NULL,
        \`entityType\` varchar(32) NULL,
        \`entityId\` varchar(64) NULL,
        \`status\` varchar(8) NOT NULL DEFAULT 'OK',
        \`httpStatus\` smallint unsigned NULL,
        \`ip\` varchar(64) NULL,
        \`details\` json NULL,
        PRIMARY KEY (\`id\`),
        KEY \`IDX_audit_logs_created\` (\`createdAt\`),
        KEY \`IDX_audit_logs_user\` (\`userId\`, \`createdAt\`),
        KEY \`IDX_audit_logs_action\` (\`action\`, \`createdAt\`),
        KEY \`IDX_audit_logs_entity\` (\`entityType\`, \`entityId\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `audit_logs`');
  }
}
