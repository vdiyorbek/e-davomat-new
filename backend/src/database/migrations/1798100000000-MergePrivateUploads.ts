import { cp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Eski `private_uploads/` ni `uploads/` ga qo‘shadi: fayllar ko‘chiriladi (mavjudlari ustiga yozilmaydi),
 * bazadagi `private_uploads/...` manzillari `uploads/...` ga o‘zgartiriladi.
 * Fayl qadami xavfsiz: papka bo‘lmasa, hech narsa qilmaydi; nusxa muvaffaqiyatli bo‘lgandagina eski papka o‘chadi.
 */
export class MergePrivateUploads1798100000000 implements MigrationInterface {
  name = 'MergePrivateUploads1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['attendance_excuses', 'inspector_talks']) {
      await queryRunner.query(
        `UPDATE \`${table}\` SET \`pdfPath\` = REPLACE(\`pdfPath\`, 'private_uploads/', 'uploads/') WHERE \`pdfPath\` LIKE 'private\\_uploads/%'`,
      );
    }

    const legacy = join(process.cwd(), 'private_uploads');
    const target = join(process.cwd(), 'uploads');
    const exists = await stat(legacy).then(
      (info) => info.isDirectory(),
      () => false,
    );
    if (!exists) return;
    try {
      await cp(legacy, target, {
        recursive: true,
        force: false,
        errorOnExist: false,
      });
      // Hammasi ko‘chirildi — eski papka olib tashlanadi.
      await rm(legacy, { recursive: true, force: true });
    } catch {
      // Ko‘chirib bo‘lmadi: eski papka qoladi, qo‘lda ko‘chirish mumkin (rsync -a private_uploads/ uploads/).
    }
  }

  public async down(): Promise<void> {
    // Qaytarish yo‘q: fayllar va manzillar `uploads/` da qoladi.
  }
}
