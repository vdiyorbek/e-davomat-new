import { MigrationInterface, QueryRunner } from 'typeorm';

export class ClickBilling1798300000000 implements MigrationInterface {
  name = 'ClickBilling1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Click SHOP API: maxfiy kalit shifrlangan saqlanadi (providerTokenEnc kabi).
    await queryRunner.query(
      'ALTER TABLE `parent_billing_config` ADD COLUMN `clickServiceId` varchar(32) NULL, ADD COLUMN `clickMerchantId` varchar(32) NULL, ADD COLUMN `clickMerchantUserId` varchar(32) NULL, ADD COLUMN `clickSecretEnc` text NULL',
    );
    // To‘lov qaysi yo‘l bilan (TELEGRAM | CLICK) va Click tranzaksiya raqami.
    await queryRunner.query(
      "ALTER TABLE `parent_payments` ADD COLUMN `provider` varchar(10) NOT NULL DEFAULT 'TELEGRAM', ADD COLUMN `clickTransId` varchar(32) NULL, ADD UNIQUE KEY `UQ_parent_payments_click` (`clickTransId`)",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `parent_payments` DROP INDEX `UQ_parent_payments_click`, DROP COLUMN `clickTransId`, DROP COLUMN `provider`',
    );
    await queryRunner.query(
      'ALTER TABLE `parent_billing_config` DROP COLUMN `clickSecretEnc`, DROP COLUMN `clickMerchantUserId`, DROP COLUMN `clickMerchantId`, DROP COLUMN `clickServiceId`',
    );
  }
}
