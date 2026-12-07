import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentFeedback1798800000000 implements MigrationInterface {
  name = 'ParentFeedback1798800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ota-onalarning takliflari va murojaatlari (Mini App → Sozlamalar). Faqat bosh administrator ko‘radi va javob beradi.
    await queryRunner.query(`
      CREATE TABLE \`parent_feedback\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`linkId\` int unsigned NOT NULL,
        \`kind\` varchar(12) NOT NULL,
        \`message\` text NOT NULL,
        \`context\` varchar(300) NULL,
        \`status\` varchar(12) NOT NULL DEFAULT 'NEW',
        \`replyText\` text NULL,
        \`repliedAt\` datetime(3) NULL,
        \`repliedByUserId\` int unsigned NULL,
        \`readAt\` datetime(3) NULL,
        \`parentSeenAt\` datetime(3) NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        KEY \`IDX_parent_feedback_status\` (\`status\`, \`createdAt\`),
        KEY \`IDX_parent_feedback_link\` (\`linkId\`, \`createdAt\`),
        CONSTRAINT \`FK_parent_feedback_link\` FOREIGN KEY (\`linkId\`) REFERENCES \`parent_telegram_links\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_feedback`');
  }
}
