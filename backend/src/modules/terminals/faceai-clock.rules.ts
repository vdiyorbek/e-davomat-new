/**
 * FaceAI kamerasi soatini server soati bilan solishtirish qoidalari (sof funksiyalar, tarmoqsiz).
 *
 * Kamera `/device/time/get` da vaqtni unix epoch ko‘rinishida beradi. Hujjat matnida «millisekund» deyilgan,
 * lekin misol javobda 10 xonali qiymat (soniya) turibdi, shuning uchun ikkala ko‘rinish xonalar soniga qarab
 * taniladi. Qiymat haqiqiy UTC epoch deb talqin qilinadi (push voqealari vaqti ham shunday).
 */

/** Shundan kichik farq — soat «aniq»: qayta yozilmaydi. */
export const SYNC_TOLERANCE_MS = 2_000;
/** Yozgandan keyin qayta o‘qilganda shundan kichik farq — tasdiqlangan hisoblanadi. */
export const VERIFY_TOLERANCE_MS = 5_000;
/** Shundan katta farqda sinxronlash alohida tasdiq talab qiladi, ommaviy sinxronlashda esa o‘tkazib yuboriladi. */
export const LARGE_DRIFT_MS = 600_000;
/** Push qabul qiluvchi kameradan kelgan voqeani shuncha oldin «kelajak» deb rad etadi. */
export const PUSH_FUTURE_LIMIT_MS = 300_000;

const WARNING_SECONDS = 5;
const CRITICAL_SECONDS = 30;
/** Vaqt zonasi xatosiga o‘xshash farq: shu qadamga karrali (daqiqa), kamida 30 daqiqa, ko‘pi bilan 14 soat. */
const OFFSET_STEP_MINUTES = 30;
const OFFSET_MAX_MINUTES = 14 * 60;
const OFFSET_TOLERANCE_MINUTES = 1;

export type CameraEpochUnit = 'seconds' | 'milliseconds';

export interface ParsedCameraEpoch {
  /** Unix millisekund (soniya bo‘lsa, ×1000). */
  ms: number;
  unit: CameraEpochUnit;
}

/**
 * Kamera yuborgan vaqt qiymati → unix millisekund. 12 va undan ko‘p xonali raqam — millisekund,
 * qisqasi — soniya. Raqamga o‘xshamasa `null`.
 */
export function parseCameraEpoch(value: unknown): ParsedCameraEpoch | null {
  const text =
    typeof value === 'number' && Number.isFinite(value)
      ? String(Math.trunc(value))
      : typeof value === 'string'
        ? value.trim()
        : '';
  const match = /^(\d{1,14})(?:\.\d+)?$/.exec(text);
  if (!match) return null;
  const whole = match[1];
  const unit: CameraEpochUnit = whole.length >= 12 ? 'milliseconds' : 'seconds';
  const number = Number(whole);
  return { ms: unit === 'seconds' ? number * 1000 : number, unit };
}

export interface ClockMeasurement {
  /** Kamera soati (unix ms); soniya aniqligida kelgan bo‘lsa, kesilgan qismning o‘rtasiga qo‘yilgan. */
  cameraMs: number;
  /** So‘rov yuborilgan va javob olingan paytning o‘rtasi (server soati, unix ms). */
  serverMs: number;
  roundTripMs: number;
  /** Kamera − server (ms). Musbat — kamera oldinda. */
  driftMs: number;
}

/**
 * Kamera qiymati va so‘rovning boshi/oxiri vaqtidan farqni hisoblaydi. Kamera soatni so‘rov kelgan
 * paytda o‘qiydi, ya’ni taxminan o‘rtada. Soniya aniqligidagi qiymat 0…1 s kesilgan bo‘ladi: o‘rtasini olamiz.
 */
export function measureClock(
  parsed: ParsedCameraEpoch,
  startedAt: number,
  finishedAt: number,
): ClockMeasurement {
  const roundTripMs = Math.max(0, finishedAt - startedAt);
  const serverMs = startedAt + roundTripMs / 2;
  const cameraMs = parsed.unit === 'seconds' ? parsed.ms + 500 : parsed.ms;
  return {
    cameraMs,
    serverMs,
    roundTripMs,
    driftMs: Math.round(cameraMs - serverMs),
  };
}

export type ClockStatus = 'SYNCED' | 'WARNING' | 'CRITICAL';

/** Hikvision soati bilan bir xil chegaralar: ≤5 s — aniq, ≤30 s — ogohlantirish, undan katta — jiddiy. */
export function classifyDrift(driftMs: number): ClockStatus {
  const seconds = Math.abs(driftMs) / 1000;
  if (seconds <= WARNING_SECONDS) return 'SYNCED';
  if (seconds <= CRITICAL_SECONDS) return 'WARNING';
  return 'CRITICAL';
}

/**
 * Farq butun soatga (yoki yarim soatga) deyarli teng bo‘lsa — shu farq (daqiqada, ishorasi bilan), aks holda `null`.
 * Bu odatda vaqt zonasi/«mahalliy vaqt» formati farqi: kamera ekranidagi soat to‘g‘ri bo‘lishi mumkin,
 * shuning uchun bunday farqda soatni ko‘r-ko‘rona yozmaymiz.
 */
export function offsetLikeMinutes(driftMs: number): number | null {
  const minutes = driftMs / 60_000;
  const rounded =
    Math.round(minutes / OFFSET_STEP_MINUTES) * OFFSET_STEP_MINUTES;
  if (rounded === 0 || Math.abs(rounded) > OFFSET_MAX_MINUTES) return null;
  return Math.abs(minutes - rounded) <= OFFSET_TOLERANCE_MINUTES
    ? rounded
    : null;
}

/** Kamera oldinda bo‘lib, voqealari push qabul qiluvchida «kelajak vaqti» sifatida rad etiladimi. */
export function eventsWouldBeRejected(driftMs: number): boolean {
  return driftMs > PUSH_FUTURE_LIMIT_MS;
}

/** Farqni odam o‘qiydigan matnga aylantiradi: `12 s oldinda`, `5 soat orqada`. */
export function describeDrift(driftSeconds: number): string {
  const abs = Math.abs(driftSeconds);
  const side = driftSeconds < 0 ? 'orqada' : 'oldinda';
  if (abs < 60) return `${abs} s ${side}`;
  if (abs < 3600) return `${Math.round(abs / 60)} daqiqa ${side}`;
  if (abs < 86_400) {
    const hours = Math.floor(abs / 3600);
    const minutes = Math.round((abs % 3600) / 60);
    return `${hours} soat${minutes ? ` ${minutes} daqiqa` : ''} ${side}`;
  }
  return `${Math.round(abs / 86_400)} kun ${side}`;
}
