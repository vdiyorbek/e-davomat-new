/**
 * Vaqt ustunlari bazada UTC'da saqlanadi. Toshkent kuni/oyi chegaralari (UTC+5, yozgi vaqtsiz)
 * shu yerda UTC sanasiga aylantiriladi va SQL’ga parametr sifatida beriladi.
 */
const TASHKENT_OFFSET = '+05:00';

/** `YYYY-MM-DD` Toshkent kunining boshi (00:00) — UTC lahza sifatida. */
export function tashkentDayStart(date: string): Date {
  return new Date(`${date}T00:00:00${TASHKENT_OFFSET}`);
}

/** `YYYY-MM` oyining birinchi kuni boshi; `shift` — oylar siljishi (manfiy bo‘lishi mumkin). */
export function tashkentMonthStart(month: string, shift = 0): Date {
  const [y = 2026, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + shift, 1));
  const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  return tashkentDayStart(key);
}
