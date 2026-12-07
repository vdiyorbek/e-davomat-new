import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ota-onalar jadvallarida vaqt ustunlari UTC'da saqlanadi (ilova sanalarni UTC yozadi).
 * Server MySQL mahalliy vaqtda (masalan, Toshkent) ishlasa, `NOW()` bilan solishtirganda
 * 5 soatlik xato bo‘lardi. Bu migratsiya faqat standart qiymatlarni UTC ga o‘tkazadi.
 * Mavjud qatorlarni butun baza uchun BIR MARTA `scripts/fix-db-timestamps.cjs` o‘giradi
 * (ikki marta o‘girilib ketmasligi uchun o‘girish faqat shu skriptda).
 */
export class ParentUtcTimestamps1797000000000 implements MigrationInterface {
  name = 'ParentUtcTimestamps1797000000000';

  private readonly defaults: [string, string][] = [
    ['parent_messages', 'createdAt'],
    ['parent_payments', 'createdAt'],
    ['parent_broadcasts', 'createdAt'],
    ['parent_telegram_links', 'createdAt'],
    ['parent_reminders', 'sentAt'],
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column] of this.defaults) {
      await queryRunner.query(
        `ALTER TABLE \`${table}\` ALTER COLUMN \`${column}\` SET DEFAULT (UTC_TIMESTAMP(3))`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, column] of this.defaults) {
      await queryRunner.query(
        `ALTER TABLE \`${table}\` ALTER COLUMN \`${column}\` SET DEFAULT (CURRENT_TIMESTAMP(3))`,
      );
    }
  }
}
