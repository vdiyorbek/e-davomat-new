import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentBroadcastAttachment1797100000000 implements MigrationInterface {
  name = 'ParentBroadcastAttachment1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // E'longa biriktirilgan fayl (rasm/video/PDF): {kind, file, name, mime, size, fileId?}
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` ADD COLUMN `attachment` json NULL AFTER `audience`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_broadcasts` DROP COLUMN `attachment`',
    );
  }
}
