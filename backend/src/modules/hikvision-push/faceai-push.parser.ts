import { createHash } from 'node:crypto';

import type { NormalizedPush } from './hikvision-push.parser';

const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * FaceAI (xitoycha yuz tanish kamerasi) HTTP push qoidasi.
 *
 * Kamera har solishtirish natijasini `accessRecord` JSON bilan yuboradi:
 *   faceId  — kameradagi shaxs ID'si (biz kameraga PNFL'ni faceId qilib yuklaymiz),
 *   act     — 1 tanildi, 0 tanilmadi,
 *   datetime — unix vaqt (soniya, UTC),
 *   image   — base64 JPEG.
 * Tana ikki ko‘rinishda kelishi mumkin: xom JSON yoki
 * `application/x-www-form-urlencoded` (accessRecord=<JSON>).
 */
function recordFrom(contentType: string, body: Buffer): unknown {
  const text = body.toString('utf8').trim();
  if (text === '') return null;

  let json = text;
  if (!text.startsWith('{')) {
    if (!/urlencoded|text\/plain/i.test(contentType)) return null;
    const value = new URLSearchParams(text).get('accessRecord');
    if (!value) return null;
    json = value;
  }

  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const inner = parsed.accessRecord;
    return inner && typeof inner === 'object' ? inner : parsed;
  } catch {
    return null;
  }
}

function pictureFrom(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value === '') return null;
  const raw = value.replace(/^data:[^;,]+;base64,/i, '');
  // base64 hajmi tanadan kichik bo‘lishi kerak (tana limiti serverda ham bor).
  if (raw.length > Math.ceil((MAX_PICTURE_BYTES * 4) / 3) + 8) return null;
  const image = Buffer.from(raw, 'base64');
  if (image.length < 100 || image.length > MAX_PICTURE_BYTES) return null;
  return image.subarray(0, 3).equals(JPEG_MAGIC) ? image : null;
}

/**
 * Kamerada tartib raqami yo‘q, shuning uchun serialNo vaqt + faceId'dan
 * deterministik yasaladi: bir xil so‘rovning qayta yuborilishi takroriy
 * yozuv yaratmaydi. 10 xonali soniya + 6 xonali xesh = 16 raqam.
 */
export function faceAiSerial(epochSeconds: number, faceId: string): string {
  const digest = createHash('sha1').update(faceId, 'utf8').digest();
  const suffix = digest.readUInt32BE(0) % 1_000_000;
  return `${epochSeconds}${String(suffix).padStart(6, '0')}`;
}

export function normalizeFaceAiPush(
  contentType: string,
  body: Buffer,
  now = Date.now(),
): NormalizedPush {
  const record = recordFrom(contentType, body) as Record<
    string,
    unknown
  > | null;
  if (!record) return { ok: false, reason: 'format' };

  // Tanilmagan yuz (act=0), begona shaxs va heartbeat davomatga kirmaydi.
  if (Number(record.act) !== 1) return { ok: false, reason: 'not-recognized' };

  const rawFaceId =
    typeof record.faceId === 'string' ? record.faceId.trim() : '';
  // Kameraga ID harf prefiksi (`P`) bilan yuklanadi: sof raqamli uzun ID ni ba'zi proshivkalar
  // songa aylantirib, shaxslar bir-birining ustiga yozilib ketadi. Eski (prefikssiz) ID ham qabul qilinadi.
  const faceId = rawFaceId.replace(/^P/i, '');
  if (!/^\d{14}$/.test(faceId)) return { ok: false, reason: 'pnfl' };

  const epoch = Number(record.datetime);
  if (
    !Number.isSafeInteger(epoch) ||
    epoch < 946_684_800 ||
    epoch > 4_102_444_800
  )
    return { ok: false, reason: 'time' };
  const eventMs = epoch * 1000;
  if (eventMs > now + 300_000) return { ok: false, reason: 'time' };

  return {
    ok: true,
    event: {
      pnfl: faceId,
      serialNo: faceAiSerial(epoch, faceId),
      eventAt: new Date(eventMs).toISOString(),
      // Hikvision face eventi bilan bir xil kodlar: hisob-kitob shuni kutadi.
      major: 5,
      minor: 75,
      pictureURL: null,
      picture: pictureFrom(record.image),
    },
  };
}
