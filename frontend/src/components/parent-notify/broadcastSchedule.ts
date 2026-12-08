import { addDays } from '@/lib/date';

/**
 * Rejalashtirilgan yuborish: vaqt Toshkent bo‘yicha (UTC+5, yozgi vaqt yo‘q) tanlanadi va serverga
 * vaqt zonasi bilan ISO ko‘rinishida boradi. Chegaralar serverniki bilan bir xil (1 daqiqa … 90 kun);
 * frontend bir oz ehtiyotkorroq: tanlash va tasdiqlash orasida vaqt o‘tib ketmasligi uchun 2 daqiqa talab qiladi.
 */
export const SCHEDULE_OFFSET = '+05:00';
export const SCHEDULE_MIN_LEAD_MINUTES = 2;
export const SCHEDULE_MAX_DAYS = 90;
const QUIET_FROM_HOUR = 21;
const QUIET_TO_HOUR = 7;

export type ScheduleMode = 'now' | 'later';
export type ScheduleProblem = 'incomplete' | 'past' | 'tooFar';

/** `YYYY-MM-DD` + `HH:mm` (Toshkent) → `2026-12-09T09:30:00+05:00`. */
export function sendAtIso(date: string, time: string): string {
    return `${date}T${time}:00${SCHEDULE_OFFSET}`;
}

export function scheduleProblem(date: string, time: string, now: Date = new Date()): ScheduleProblem | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return 'incomplete';
    const at = new Date(sendAtIso(date, time)).getTime();
    if (Number.isNaN(at)) return 'incomplete';
    const lead = at - now.getTime();
    if (lead < SCHEDULE_MIN_LEAD_MINUTES * 60_000) return 'past';
    if (lead > SCHEDULE_MAX_DAYS * 86_400_000) return 'tooFar';
    return null;
}

/**
 * Boshlang‘ich qiymat: hozirdan bir soat keyin, 5 daqiqaga yaxlitlangan (Toshkent vaqti).
 * `toISOString()` bu yerda faqat «Toshkent soati» ni o‘qish uchun ishlatiladi (UTC+5 qo‘shilgan).
 */
export function defaultSchedule(now: Date = new Date()): { date: string; time: string } {
    const local = new Date(now.getTime() + 5 * 3_600_000 + 3_600_000);
    const minutes = local.getUTCMinutes();
    local.setUTCMinutes(minutes + ((5 - (minutes % 5)) % 5), 0, 0);
    const iso = local.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/**
 * Serverdagi `sendAfter` bilan bir xil: oddiy xabar tungi tinchlik vaqtiga (21:00–07:00) tushsa,
 * ertalab 07:00 ga suriladi; shoshilinch xabar aynan tanlangan vaqtda ketadi.
 */
export function effectiveSchedule(date: string, time: string, urgent: boolean): { date: string; time: string; shifted: boolean } {
    const hour = Number(time.slice(0, 2));
    if (urgent || (hour >= QUIET_TO_HOUR && hour < QUIET_FROM_HOUR)) return { date, time, shifted: false };
    return { date: hour >= QUIET_FROM_HOUR ? addDays(date, 1) : date, time: '07:00', shifted: true };
}
