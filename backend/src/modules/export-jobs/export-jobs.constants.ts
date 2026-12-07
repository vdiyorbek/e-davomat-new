export const EXPORT_QUEUE = 'attendance-export';
export const EXPORT_JOB = 'run-export';

/** Ota-onalarga xabarlar jurnali eksporti (davomat eksportlaridan alohida ko‘rsatiladi). */
export const PARENT_MESSAGES_KIND = 'PARENT_MESSAGES';

export interface ExportQueueJob {
  jobId: number;
}

/** Tayyor fayl shuncha kun saqlanadi. */
export const EXPORT_RETENTION_DAYS = 7;

/** Bitta foydalanuvchining bir vaqtdagi faol topshiriqlari. */
export const EXPORT_MAX_ACTIVE_PER_USER = 3;

/** Shu hajmdan kichik eksport sahifada kutib turilib, o‘zi yuklab olinadi. */
export const EXPORT_QUICK_ROWS = 5000;
export const EXPORT_QUICK_DAYS = 7;
