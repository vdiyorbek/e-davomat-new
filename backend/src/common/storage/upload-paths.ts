import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/** Barcha yuklangan fayllar faqat `uploads/` ostida saqlanadi. */
export const UPLOADS_ROOT = 'uploads';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** DB dagi `uploads/<papka>/<uuid>.pdf` manzilini tekshiradi; UUID ni qaytaradi. */
export function matchUuidPdf(folder: string, dbPath: string): string | null {
  const match = new RegExp(
    `^${UPLOADS_ROOT}\\/${folder}\\/(${UUID})\\.pdf$`,
  ).exec(dbPath);
  return match ? match[1] : null;
}

/** Yangi fayl yo‘li (DB ga yoziladigan). */
export function uploadDbPath(folder: string, filename: string): string {
  return `${UPLOADS_ROOT}/${folder}/${filename}`;
}

export function uploadDir(folder: string): string {
  return join(process.cwd(), UPLOADS_ROOT, folder);
}

function filePath(folder: string, filename: string): string {
  return join(process.cwd(), UPLOADS_ROOT, folder, filename);
}

/** `uploads/<papka>/<fayl>` ni o‘qiydi (ENOENT — topilmadi). */
export function readUploadFile(
  folder: string,
  filename: string,
): Promise<Buffer> {
  return readFile(filePath(folder, filename));
}

/** Faylni o‘chiradi (xatolar e’tiborsiz). */
export async function removeUploadFile(
  folder: string,
  filename: string,
): Promise<void> {
  await unlink(filePath(folder, filename)).catch(() => undefined);
}
