import { faceAiSerial } from '../hikvision-push/faceai-push.parser';
import { tashkentDate } from '../hikvision-push/hikvision-push.types';
import {
  pnflFromCameraFaceId,
  type FaceAiRecord,
} from '../terminals/faceai.service';

/** Toshkent: UTC+5. Kamera vaqti odatda shunday sozlanadi. */
export const DEFAULT_UTC_OFFSET_MINUTES = 300;
export const MIN_UTC_OFFSET_MINUTES = -720;
export const MAX_UTC_OFFSET_MINUTES = 840;

/** Push qabul qiluvchi ham shuncha oldinroq vaqtni «kelajak» deb rad etadi. */
export const MAX_FUTURE_MS = 300_000;
/** Bazadagi voqea bilan «bir xil» deb hisoblash uchun soniyalardagi farq. */
export const MATCH_TOLERANCE_SECONDS = 2;
const SHIFT_STEP_MINUTES = 15;
/** «UTC farqi noto‘g‘ri» deyish uchun boshqa farqda kamida shuncha (va tekshirilganlarning shuncha ulushi) mos kelishi kerak. */
const MIN_MISMATCH_MATCHES = 3;
const MIN_MISMATCH_SHARE = 0.2;

export interface NormalizedEvent {
  pnfl: string;
  /** Unix soniya (UTC). */
  epoch: number;
  /** Push bilan bir xil usulda yasalgan: bir xil voqea ikki marta yozilmaydi. */
  serial: string;
  /** Toshkent sanasi (`YYYY-MM-DD`). */
  date: string;
  /** Kamera yozgan asl vaqt matni. */
  cameraText: string;
}

export interface SkippedCounts {
  /** `recg_type` yuz-bazaga mos kelish emas. */
  notRecognized: number;
  /** ID tizim formatida (`P`+14 raqam) emas: begona yuz yoki kamerada qo‘lda qo‘shilgan. */
  notPnfl: number;
  badTime: number;
  /** Hozirgidan kech vaqt: UTC farqi yoki kamera soati noto‘g‘ri. */
  future: number;
  /** So‘ralgan kunlardan tashqari (kamera oraliqni e’tiborsiz qoldirgan). */
  outOfRange: number;
  /** Bir soniyada bir shaxsning takroriy yozuvi. */
  duplicates: number;
}

export const emptySkipped = (): SkippedCounts => ({
  notRecognized: 0,
  notPnfl: 0,
  badTime: 0,
  future: 0,
  outOfRange: 0,
  duplicates: 0,
});

/** `YYYY-MM-DD` haqiqiy kalendar sanasimi. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** `from`…`to` (ikkalasi ham kiradi) kunlari ro‘yxati. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Toshkent kunining chegaralari (unix soniya, oxirgi soniya ham kiradi). */
export function tashkentDayBounds(date: string): {
  start: number;
  end: number;
} {
  const start = Date.parse(`${date}T00:00:00+05:00`) / 1000;
  return { start, end: start + 86_399 };
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Unix soniya → `YYYY-MM-DD hh:mm:ss` (UTC ga `utcOffsetMinutes` qo‘shilgan mahalliy vaqt). */
export function formatLocal(
  epochSeconds: number,
  utcOffsetMinutes: number,
): string {
  const at = new Date((epochSeconds + utcOffsetMinutes * 60) * 1000);
  return (
    `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ` +
    `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}`
  );
}

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;

/**
 * Kamera yozgan mahalliy vaqt matni → unix soniya (UTC). Matn 10 xonali raqam bo‘lsa, u allaqachon unix vaqt.
 * Tushunib bo‘lmasa yoki sana mavjud bo‘lmasa (masalan, 13-oy) — `null`.
 */
export function parseLocal(
  text: string,
  utcOffsetMinutes: number,
): number | null {
  const value = text.trim();
  if (/^\d{10}$/.test(value)) return Number(value);

  const match = LOCAL_TIME.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour
  ) {
    return null;
  }
  return Math.floor(ms / 1000) - utcOffsetMinutes * 60;
}

export interface NormalizeOptions {
  utcOffsetMinutes: number;
  /** Hozirgi vaqt (ms). */
  now: number;
  /** Ruxsat etilgan oraliq (unix soniya, ikkala chegara kiradi). */
  rangeStart: number;
  rangeEnd: number;
}

export interface NormalizedResult {
  events: NormalizedEvent[];
  skipped: SkippedCounts;
  /** O‘tkazib yuborilgan `recg_type` qiymatlari (tashxis uchun). */
  skippedTypes: number[];
}

/** Kamera yozuvlarini tizim voqealariga aylantiradi: yaroqsizlarini sanab, takrorlarini bitta qiladi. */
export function normalizeRecords(
  records: FaceAiRecord[],
  options: NormalizeOptions,
): NormalizedResult {
  const skipped = emptySkipped();
  const skippedTypes = new Set<number>();
  const events = new Map<string, NormalizedEvent>();

  for (const record of records) {
    if (record.recgType !== null && record.recgType !== 1) {
      skipped.notRecognized++;
      skippedTypes.add(record.recgType);
      continue;
    }
    const pnfl = pnflFromCameraFaceId(record.faceId);
    if (!pnfl) {
      skipped.notPnfl++;
      continue;
    }
    const epoch = parseLocal(record.datetime, options.utcOffsetMinutes);
    if (epoch === null || epoch < 946_684_800 || epoch > 4_102_444_800) {
      skipped.badTime++;
      continue;
    }
    if (epoch * 1000 > options.now + MAX_FUTURE_MS) {
      skipped.future++;
      continue;
    }
    if (epoch < options.rangeStart || epoch > options.rangeEnd) {
      skipped.outOfRange++;
      continue;
    }
    const serial = faceAiSerial(epoch, pnfl);
    if (events.has(serial)) {
      skipped.duplicates++;
      continue;
    }
    events.set(serial, {
      pnfl,
      epoch,
      serial,
      date: tashkentDate(new Date(epoch * 1000)),
      cameraText: record.datetime,
    });
  }

  return {
    events: [...events.values()],
    skipped,
    skippedTypes: [...skippedTypes].sort((a, b) => a - b),
  };
}

/** Bazadagi voqealar vaqtlari (unix soniya), shaxs (PNFL) bo‘yicha. */
export type EpochsByPnfl = Map<string, Set<number>>;

/** Shaxsning bazadagi voqealari orasida `epoch` ga ±tolerance soniyada yaqini bormi. */
export function hasNearby(
  epochs: Set<number> | undefined,
  epoch: number,
  tolerance = MATCH_TOLERANCE_SECONDS,
): boolean {
  if (!epochs) return false;
  for (let delta = -tolerance; delta <= tolerance; delta++) {
    if (epochs.has(epoch + delta)) return true;
  }
  return false;
}

export type CalibrationStatus = 'verified' | 'mismatch' | 'unverified';

export interface Calibration {
  status: CalibrationStatus;
  /** Bazadagi (push orqali kelgan) voqeaga aynan mos tushgan yozuvlar. */
  exactMatches: number;
  /** `mismatch`/`unverified`: bazadagi voqealarga eng ko‘p mos tushadigan siljish (soniya), yozuv vaqtiga qo‘shiladi. */
  shiftSeconds: number | null;
  /** Shu siljishga to‘g‘ri keladigan UTC farqi (daqiqa). */
  suggestedOffsetMinutes: number | null;
  /** Shu siljish bo‘yicha mos tushgan yozuvlar. */
  shiftMatches: number;
}

/**
 * Kamera mahalliy vaqtini qaysi UTC farqi bilan o‘qish kerakligini bazadagi (push orqali kelgan) voqealar bilan
 * solishtirib tekshiradi: bir xil shaxs, bir xil soniya — to‘g‘ri farq. Boshqa farqda ko‘proq mos tushsa — noto‘g‘ri.
 * Bazada mos voqea bo‘lmasa, tekshirib bo‘lmaydi (`unverified`).
 */
export function calibrate(
  events: NormalizedEvent[],
  db: EpochsByPnfl,
  utcOffsetMinutes: number,
): Calibration {
  const known = events.filter((event) => db.has(event.pnfl));

  let exact = 0;
  for (const event of known) {
    if (hasNearby(db.get(event.pnfl), event.epoch)) exact++;
  }

  let best = { shiftSeconds: 0, matches: 0 };
  if (known.length > 0) {
    for (
      let real = MIN_UTC_OFFSET_MINUTES;
      real <= MAX_UTC_OFFSET_MINUTES;
      real += SHIFT_STEP_MINUTES
    ) {
      if (real === utcOffsetMinutes) continue;
      // Yozuv vaqti `epoch`; agar kamera haqiqatan `real` farqda bo‘lsa, to‘g‘ri vaqt `epoch + shift` bo‘ladi.
      const shiftSeconds = (utcOffsetMinutes - real) * 60;
      let matches = 0;
      for (const event of known) {
        if (hasNearby(db.get(event.pnfl), event.epoch + shiftSeconds))
          matches++;
      }
      if (
        matches > best.matches ||
        (matches === best.matches &&
          matches > 0 &&
          Math.abs(shiftSeconds) < Math.abs(best.shiftSeconds))
      ) {
        best = { shiftSeconds, matches };
      }
    }
  }

  if (exact >= 1 && exact >= 2 * best.matches) {
    return {
      status: 'verified',
      exactMatches: exact,
      shiftSeconds: null,
      suggestedOffsetMinutes: null,
      shiftMatches: 0,
    };
  }

  // Tasodifiy mos kelishlar (bir kishining 15 daqiqaga karrali farqli voqealari) noto‘g‘ri xulosa bermasligi uchun
  // «noto‘g‘ri» deyish uchun dalil ham soni, ham ulushi bo‘yicha yetarli bo‘lishi kerak.
  const mismatchFloor = Math.max(
    MIN_MISMATCH_MATCHES,
    Math.ceil(known.length * MIN_MISMATCH_SHARE),
  );
  const status: CalibrationStatus =
    best.matches >= mismatchFloor && best.matches > 3 * exact
      ? 'mismatch'
      : 'unverified';
  return {
    status,
    exactMatches: exact,
    // `unverified` da ham kuchsiz belgi sifatida qaytariladi (interfeysda ko‘rsatiladi).
    shiftSeconds: best.matches > 0 ? best.shiftSeconds : null,
    suggestedOffsetMinutes:
      best.matches > 0 ? utcOffsetMinutes - best.shiftSeconds / 60 : null,
    shiftMatches: best.matches,
  };
}
