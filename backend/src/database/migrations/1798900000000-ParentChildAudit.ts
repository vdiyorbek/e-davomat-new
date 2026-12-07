import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentChildAudit1798900000000 implements MigrationInterface {
  name = 'ParentChildAudit1798900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ota-ona ↔ farzand bog‘lanishlari tarixi: qanday ulangan (rasm, administrator, ota-ona o‘zi) va kim nima qilgan.
    await queryRunner.query(`
      CREATE TABLE \`parent_child_audit\` (
        \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
        \`phoneKey\` varchar(9) NOT NULL,
        \`personId\` int unsigned NOT NULL,
        \`action\` varchar(10) NOT NULL,
        \`source\` varchar(10) NOT NULL,
        \`byUserId\` int unsigned NULL,
        \`note\` varchar(300) NULL,
        \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        KEY \`IDX_parent_child_audit_phone\` (\`phoneKey\`, \`createdAt\`),
        KEY \`IDX_parent_child_audit_person\` (\`personId\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `parent_child_audit`');
  }
}
