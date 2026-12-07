import { MigrationInterface, QueryRunner } from 'typeorm';

export class ParentAbout1798400000000 implements MigrationInterface {
  name = 'ParentAbout1798400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Mini App «Dastur haqida»: tashkilot (MCHJ) ma’lumotlari — bosh administrator tahrirlaydi.
    await queryRunner.query(
      'ALTER TABLE `parent_billing_config` ADD COLUMN `aboutCompany` varchar(200) NULL, ADD COLUMN `aboutInn` varchar(20) NULL, ADD COLUMN `aboutAddress` varchar(300) NULL, ADD COLUMN `aboutPhone` varchar(60) NULL, ADD COLUMN `aboutEmail` varchar(120) NULL, ADD COLUMN `aboutSite` varchar(200) NULL, ADD COLUMN `aboutText` varchar(600) NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_billing_config` DROP COLUMN `aboutText`, DROP COLUMN `aboutSite`, DROP COLUMN `aboutEmail`, DROP COLUMN `aboutPhone`, DROP COLUMN `aboutAddress`, DROP COLUMN `aboutInn`, DROP COLUMN `aboutCompany`',
    );
  }
}
