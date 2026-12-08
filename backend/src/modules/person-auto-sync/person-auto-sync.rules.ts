/**
 * Avto-yuklash qoidalari (sozlanadigan emas, kod ichida): barcha vaqt chegaralari bir joyda.
 */

/** So‘rov shuncha soniya o‘zgarmay tursagina qayta ishlanadi (rasm ketma-ket almashsa — bir marta). */
export const AUTO_SYNC_DEBOUNCE_SECONDS = 10;

/** Bir siklda ko‘pi bilan shuncha shaxs qayta ishlanadi. */
export const AUTO_SYNC_DRAIN_LIMIT = 200;

/** Muvaffaqiyatsiz yuklash ko‘pi bilan shuncha kun qayta uriniladi. */
export const AUTO_SYNC_RETRY_DAYS = 7;

/** Bitta shaxs-terminal juftligi uchun ko‘pi bilan shuncha muvaffaqiyatsiz urinish. */
export const AUTO_SYNC_MAX_FAILURES = 8;

/** Shu vaqtdan beri yuklanmagan bo‘lsa — SUPER_ADMIN ga bildirishnoma. */
export const AUTO_SYNC_STALLED_AFTER_HOURS = 24;

/** Bildirishnoma shu vaqtgacha (soat) har kuni eslatiladi, undan keyin to‘xtaydi. */
export const AUTO_SYNC_STALLED_NOTIFY_UNTIL_HOURS = 72;

/** Kelajakdagi a’zolik boshlangach tutib olish uchun: oxirgi shuncha kun ichida boshlanganlar. */
export const AUTO_SYNC_START_LOOKBACK_DAYS = 3;

/** Avto-yuklash natijasi qayta urinilmaydigan xato kodlari. */
export const AUTO_SYNC_NON_RETRYABLE_CODES: readonly string[] = [
  'CAMERA_WRONG_PORT',
  'CANCELLED',
  'SYNC_RECONCILIATION_REQUIRED',
  'SYNC_RESULT_UNCERTAIN',
];

/** Toshkent (UTC+5, yozgi vaqt yo‘q) sanasi: `YYYY-MM-DD`. */
export function tashkentDate(now: Date = new Date(), offsetDays = 0): string {
  const shifted = new Date(
    now.getTime() + 5 * 3_600_000 + offsetDays * 86_400_000,
  );

  return shifted.toISOString().slice(0, 10);
}
