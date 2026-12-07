import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentMessageLog1797900000000 implements MigrationInterface {
  name = 'ParentMessageLog1797900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Jurnal: ota-onaga aynan qanday matn va rasm bilan borganini ko‘rsatish uchun.
    await queryRunner.query(
      'ALTER TABLE `parent_messages` ADD COLUMN `sentText` text NULL, ADD COLUMN `withPhoto` tinyint NULL, ADD KEY `IDX_parent_messages_status_id` (`status`, `id`), ADD KEY `IDX_parent_messages_person` (`personId`, `id`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_messages` DROP KEY `IDX_parent_messages_person`, DROP KEY `IDX_parent_messages_status_id`, DROP COLUMN `withPhoto`, DROP COLUMN `sentText`',
    );
  }
}
