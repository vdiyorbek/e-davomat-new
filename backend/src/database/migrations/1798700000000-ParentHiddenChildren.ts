import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentHiddenChildren1798700000000 implements MigrationInterface {
  name = 'ParentHiddenChildren1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ota-ona o‘z ro‘yxatidan chiqargan farzandlar: maktabning ota-ona yozuvi o‘zgarmaydi, faqat shu ota-onaga xabar va ko‘rinish to‘xtaydi.
    await queryRunner.query(`
      CREATE TABLE \`parent_hidden_children\` (
        \`phoneKey\` varchar(9) NOT NULL,
        \`personId\` int unsigned NOT NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`phoneKey\`, \`personId\`),
        KEY \`IDX_parent_hidden_person\` (\`personId\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_hidden_children`');
  }
}
