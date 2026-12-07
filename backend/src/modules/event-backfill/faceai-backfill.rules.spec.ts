import { faceAiSerial } from '../hikvision-push/faceai-push.parser';
import { normalizeFaceAiPush } from '../hikvision-push/faceai-push.parser';
import type { FaceAiRecord } from '../terminals/faceai.service';
import {
  calibrate,
  daysBetween,
  formatLocal,
  hasNearby,
  isCalendarDate,
  normalizeRecords,
  parseLocal,
  tashkentDayBounds,
  type EpochsByPnfl,
} from './faceai-backfill.rules';

const NOW = Date.parse('2026-12-06T10:00:00Z');
const PNFL_A = '31501980123456';
const PNFL_B = '41203990234567';

const record = (
  faceId: string,
  datetime: string,
  extra: Partial<FaceAiRecord> = {},
): FaceAiRecord => ({
  id: null,
  faceId,
  datetime,
  recgType: 1,
  name: null,
  ...extra,
});

describe('vaqt aylantirish', () => {
  it('parseLocal: kamera mahalliy matnini UTC unix vaqtiga aylantiradi', () => {
    // 2026-12-05 08:30:00 Toshkentda = 03:30:00 UTC.
    const utc = Date.parse('2026-12-05T03:30:00Z') / 1000;
    expect(parseLocal('2026-12-05 08:30:00', 300)).toBe(utc);
    expect(parseLocal('2026-12-05T08:30:00', 300)).toBe(utc);
    expect(parseLocal(' 2026-12-05 08:30:00.123 ', 300)).toBe(utc);
    // Kamera UTC da bo‘lsa — o‘sha matn boshqa vaqtni bildiradi.
    expect(parseLocal('2026-12-05 03:30:00', 0)).toBe(utc);
    expect(parseLocal('2026-12-05 08:30:00', 0)).toBe(utc + 5 * 3600);
  });

  it('parseLocal: 10 xonali raqam allaqachon unix vaqt; noto‘g‘ri matn va sanalar — null', () => {
    expect(parseLocal('1764905400', 300)).toBe(1764905400);
    expect(parseLocal('', 300)).toBeNull();
    expect(parseLocal('kecha', 300)).toBeNull();
    expect(parseLocal('2026-13-05 08:30:00', 300)).toBeNull();
    expect(parseLocal('2026-02-30 08:30:00', 300)).toBeNull();
    expect(parseLocal('2026-12-05 25:30:00', 300)).toBeNull();
  });

  it('formatLocal parseLocal bilan o‘zaro teskari', () => {
    for (const offset of [0, 300, -480, 345]) {
      const epoch = Date.parse('2026-12-05T21:59:59Z') / 1000;
      expect(parseLocal(formatLocal(epoch, offset), offset)).toBe(epoch);
    }
    expect(formatLocal(Date.parse('2026-12-05T19:00:00Z') / 1000, 300)).toBe(
      '2026-12-06 00:00:00',
    );
  });

  it('Toshkent kuni chegaralari va kunlar ro‘yxati', () => {
    const { start, end } = tashkentDayBounds('2026-12-05');
    expect(start).toBe(Date.parse('2026-12-04T19:00:00Z') / 1000);
    expect(end - start).toBe(86_399);
    expect(formatLocal(start, 300)).toBe('2026-12-05 00:00:00');
    expect(formatLocal(end, 300)).toBe('2026-12-05 23:59:59');

    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(isCalendarDate('2026-12-05')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-12-5')).toBe(false);
  });
});

describe('normalizeRecords', () => {
  const options = {
    utcOffsetMinutes: 300,
    now: NOW,
    rangeStart: tashkentDayBounds('2026-12-05').start,
    rangeEnd: tashkentDayBounds('2026-12-05').end,
  };

  it('push bilan bir xil serial yasaydi (bir xil voqea ikki marta yozilmaydi)', () => {
    const { events } = normalizeRecords(
      [record(`P${PNFL_A}`, '2026-12-05 08:30:00')],
      options,
    );
    expect(events).toHaveLength(1);
    const epoch = Date.parse('2026-12-05T03:30:00Z') / 1000;
    expect(events[0]).toMatchObject({
      pnfl: PNFL_A,
      epoch,
      serial: faceAiSerial(epoch, PNFL_A),
      date: '2026-12-05',
      cameraText: '2026-12-05 08:30:00',
    });

    // Xuddi shu voqeaning push ko‘rinishi bilan taqqoslaymiz.
    const push = normalizeFaceAiPush(
      'application/json',
      Buffer.from(
        JSON.stringify({ faceId: `P${PNFL_A}`, act: 1, datetime: epoch }),
      ),
      NOW,
    );
    expect(push.ok && push.event.serialNo).toBe(events[0].serial);
    expect(push.ok && push.event.eventAt).toBe(
      new Date(epoch * 1000).toISOString(),
    );
  });

  it('eski (prefikssiz) 14 xonali ID ham qabul qilinadi', () => {
    const { events } = normalizeRecords(
      [record(PNFL_B, '2026-12-05 09:00:00')],
      options,
    );
    expect(events.map((e) => e.pnfl)).toEqual([PNFL_B]);
  });

  it('yaroqsiz yozuvlarni sabab bo‘yicha sanaydi', () => {
    const result = normalizeRecords(
      [
        record(`P${PNFL_A}`, '2026-12-05 08:00:00'),
        record(`P${PNFL_A}`, '2026-12-05 08:00:00'), // takror
        record(`P${PNFL_A}`, '2026-12-05 08:00:00', { recgType: 2 }), // karta
        record(`P${PNFL_A}`, '2026-12-05 08:00:05', { recgType: 64 }),
        record('3EEA8F02F3052F1AA1608AFB161C8D13', '2026-12-05 08:01:00'),
        record('', '2026-12-05 08:02:00'),
        record(`P${PNFL_B}`, 'bugun 8:00'),
        record(`P${PNFL_B}`, '2026-12-04 10:00:00'), // so‘ralgan kundan oldin
        record(`P${PNFL_B}`, '2026-12-06 14:00:00'), // kelajak: hozir 15:00 Toshkent, shu kunda emas
      ],
      options,
    );

    expect(result.events).toHaveLength(1);
    expect(result.skipped).toEqual({
      notRecognized: 2,
      notPnfl: 2,
      badTime: 1,
      future: 0,
      outOfRange: 2,
      duplicates: 1,
    });
    expect(result.skippedTypes).toEqual([2, 64]);
  });

  it('kelajak vaqtini alohida sanaydi (UTC farqi noto‘g‘ri belgisi)', () => {
    // Hozir 2026-12-06 15:00 Toshkent. Kamera shu vaqtni UTC deb o‘qilsa, 5 soat kelajakka tushadi.
    const result = normalizeRecords(
      [record(`P${PNFL_A}`, '2026-12-06 15:00:00')],
      {
        ...options,
        utcOffsetMinutes: 0,
        rangeStart: tashkentDayBounds('2026-12-06').start,
        rangeEnd: tashkentDayBounds('2026-12-06').end,
      },
    );
    expect(result.events).toHaveLength(0);
    expect(result.skipped.future).toBe(1);

    // Push parseri ham shu chegarani (5 daqiqa) ishlatadi: bir xil mezon.
    const near = normalizeRecords(
      [record(`P${PNFL_A}`, '2026-12-06 15:04:00')],
      {
        ...options,
        rangeStart: tashkentDayBounds('2026-12-06').start,
        rangeEnd: tashkentDayBounds('2026-12-06').end,
      },
    );
    expect(near.events).toHaveLength(1);
  });
});

describe('calibrate', () => {
  const dbOf = (entries: Array<[string, number[]]>): EpochsByPnfl =>
    new Map(entries.map(([pnfl, epochs]) => [pnfl, new Set(epochs)]));

  /** Kamera yozuvlari: 5 ta shaxs-vaqt, `trueOffset` — kamera soatining haqiqiy UTC farqi. */
  const scenario = (trueOffset: number, assumed: number) => {
    // Tartibsiz oraliqlar: bir kishining voqealari 15 daqiqaga karrali farq bilan tasodifan mos tushmasin.
    const epochs = [0, 1010, 2530, 4007, 5333].map(
      (delta) => Date.parse('2026-12-05T03:30:00Z') / 1000 + delta,
    );
    const records = epochs.map((epoch, i) =>
      record(
        `P${i % 2 === 0 ? PNFL_A : PNFL_B}`,
        formatLocal(epoch, trueOffset),
      ),
    );
    const { events } = normalizeRecords(records, {
      utcOffsetMinutes: assumed,
      now: NOW,
      rangeStart: 0,
      rangeEnd: Number.MAX_SAFE_INTEGER,
    });
    const db = dbOf([
      [PNFL_A, epochs.filter((_, i) => i % 2 === 0)],
      [PNFL_B, epochs.filter((_, i) => i % 2 === 1)],
    ]);
    return { events, db };
  };

  it('to‘g‘ri UTC farqi: bazadagi voqealarga aynan mos tushadi (verified)', () => {
    const { events, db } = scenario(300, 300);
    expect(calibrate(events, db, 300)).toEqual({
      status: 'verified',
      exactMatches: 5,
      shiftSeconds: null,
      suggestedOffsetMinutes: null,
      shiftMatches: 0,
    });
  });

  it('kamera aslida UTC da, biz +5 deb o‘qigan: mismatch va to‘g‘ri farqni taklif qiladi', () => {
    const { events, db } = scenario(0, 300);
    const result = calibrate(events, db, 300);
    expect(result).toMatchObject({
      status: 'mismatch',
      exactMatches: 0,
      shiftSeconds: 5 * 3600,
      suggestedOffsetMinutes: 0,
      shiftMatches: 5,
    });
  });

  it('kamera aslida +8 da, biz +5 deb o‘qigan: mismatch, taklif +8 (480)', () => {
    const { events, db } = scenario(480, 300);
    const result = calibrate(events, db, 300);
    expect(result.status).toBe('mismatch');
    expect(result.suggestedOffsetMinutes).toBe(480);
    expect(result.shiftSeconds).toBe(-3 * 3600);
  });

  it('taklif etilgan farq bilan qayta o‘qilsa verified bo‘ladi', () => {
    const { events, db } = scenario(0, 0);
    expect(calibrate(events, db, 0).status).toBe('verified');
  });

  it('bazada shu shaxslarning voqealari bo‘lmasa — tekshirib bo‘lmaydi (unverified)', () => {
    const { events } = scenario(300, 300);
    expect(calibrate(events, new Map(), 300)).toEqual({
      status: 'unverified',
      exactMatches: 0,
      shiftSeconds: null,
      suggestedOffsetMinutes: null,
      shiftMatches: 0,
    });
    // Boshqa shaxsning voqealari ham dalil emas.
    expect(
      calibrate(events, dbOf([['99999999999999', [1, 2, 3]]]), 300).status,
    ).toBe('unverified');
  });

  it('boshqa farqda kam (tasodifiy) mos kelish «noto‘g‘ri» emas, faqat tekshirilmagan', () => {
    // 1000 ta yozuv: bazada ularning hech biri yo‘q, faqat bittasi tasodifan 5 soat siljishda mos tushadi.
    const base = Date.parse('2026-12-05T03:30:00Z') / 1000;
    const records = Array.from({ length: 1000 }, (_, i) =>
      record(`P${PNFL_A}`, formatLocal(base + i * 7, 300)),
    );
    const { events } = normalizeRecords(records, {
      utcOffsetMinutes: 300,
      now: NOW,
      rangeStart: 0,
      rangeEnd: Number.MAX_SAFE_INTEGER,
    });
    const db = dbOf([
      [PNFL_A, [base + 5 * 3600 + 100 * 7, base + 5 * 3600 + 400 * 7]],
    ]);
    const result = calibrate(events, db, 300);
    expect(result.status).toBe('unverified');
    expect(result.shiftMatches).toBeGreaterThan(0);
    expect(result.exactMatches).toBe(0);
  });

  it('±2 soniya farqni bir xil voqea deb hisoblaydi, 3 soniyani — yo‘q', () => {
    const base = Date.parse('2026-12-05T03:30:00Z') / 1000;
    const events = normalizeRecords(
      [record(`P${PNFL_A}`, '2026-12-05 08:30:00')],
      {
        utcOffsetMinutes: 300,
        now: NOW,
        rangeStart: 0,
        rangeEnd: Number.MAX_SAFE_INTEGER,
      },
    ).events;
    expect(calibrate(events, dbOf([[PNFL_A, [base + 2]]]), 300).status).toBe(
      'verified',
    );
    expect(calibrate(events, dbOf([[PNFL_A, [base + 3]]]), 300).status).toBe(
      'unverified',
    );
  });

  it('hasNearby: oraliq chegaralari', () => {
    const set = new Set([100]);
    expect(hasNearby(set, 98)).toBe(true);
    expect(hasNearby(set, 102)).toBe(true);
    expect(hasNearby(set, 97)).toBe(false);
    expect(hasNearby(set, 103)).toBe(false);
    expect(hasNearby(undefined, 100)).toBe(false);
  });
});
