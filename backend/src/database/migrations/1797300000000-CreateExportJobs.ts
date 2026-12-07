import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateExportJobs1797300000000 implements MigrationInterface {
  name = 'CreateExportJobs1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Orqa fonda tayyorlanadigan Excel eksportlari (topshiriqlar tarixi).
    await queryRunner.query(`
      CREATE TABLE \`export_jobs\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`userId\` int unsigned NOT NULL,
        \`kind\` varchar(16) NOT NULL,
        \`membershipType\` varchar(16) NOT NULL,
        \`params\` json NOT NULL,
        \`paramsHash\` char(64) NOT NULL,
        \`status\` varchar(10) NOT NULL DEFAULT 'QUEUED',
        \`progressRows\` int unsigned NOT NULL DEFAULT 0,
        \`totalRows\` int unsigned NULL,
        \`fileName\` varchar(160) NULL,
        \`filePath\` varchar(255) NULL,
        \`fileSize\` bigint unsigned NULL,
        \`error\` varchar(255) NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`startedAt\` datetime(3) NULL,
        \`finishedAt\` datetime(3) NULL,
        \`expiresAt\` datetime(3) NULL,
        PRIMARY KEY (\`id\`),
        KEY \`IDX_export_jobs_user\` (\`userId\`, \`createdAt\`),
        KEY \`IDX_export_jobs_hash\` (\`userId\`, \`paramsHash\`, \`createdAt\`),
        KEY \`IDX_export_jobs_status\` (\`status\`),
        KEY \`IDX_export_jobs_expires\` (\`expiresAt\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `export_jobs`');
  }
}
