import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAiConfig1797800000000 implements MigrationInterface {
  name = 'CreateAiConfig1797800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bitta qatorli jadval (id = 1). Gemini API kaliti shifrlangan holda saqlanadi.
    await queryRunner.query(`
      CREATE TABLE \`ai_config\` (
        \`id\` tinyint unsigned NOT NULL,
        \`apiKeyEnc\` text NULL,
        \`model\` varchar(100) NULL,
        \`updatedById\` int NULL,
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `ai_config`');
  }
}
