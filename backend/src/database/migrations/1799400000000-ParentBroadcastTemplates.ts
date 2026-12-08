import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentBroadcastTemplates1799400000000 implements MigrationInterface {
  name = 'ParentBroadcastTemplates1799400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // E’lon shablonlari: matn (tillar bo‘yicha), xabar turi, tugma va forward taqiqi.
    // Qabul qiluvchilar (kimga) va biriktirilgan fayl shablonga saqlanmaydi: ular har safar qayta tanlanadi.
    await queryRunner.query(`
      CREATE TABLE \`parent_broadcast_templates\` (
        \`id\` int unsigned NOT NULL AUTO_INCREMENT,
        \`name\` varchar(80) NOT NULL,
        \`type\` varchar(16) NOT NULL,
        \`texts\` json NOT NULL,
        \`button\` json NULL,
        \`protectContent\` tinyint NOT NULL DEFAULT 1,
        \`createdByUserId\` int unsigned NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
        \`updatedAt\` datetime(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`UQ_parent_broadcast_templates_name\` (\`name\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_broadcast_templates`');
  }
}
