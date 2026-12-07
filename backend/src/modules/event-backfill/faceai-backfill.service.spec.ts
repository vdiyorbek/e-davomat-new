jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';

import type { EventSyncTerminalLockService } from '../attendance-events/event-sync-terminal-lock.service';
import type { DailyAttendanceService } from '../daily-attendance/daily-attendance.service';
import type { EventActivityRecorder } from '../event-activity/event-activity.recorder';
import { faceAiSerial } from '../hikvision-push/faceai-push.parser';
import type { FaceAiSyncService } from '../terminals/faceai-sync.service';
import { FaceAiService } from '../terminals/faceai.service';
import type { Terminal } from '../terminals/terminal.entity';
import {
  startFakeCamera,
  type FakeCamera,
  type FakeRecord,
} from '../terminals/testing/faceai-fake-camera.testkit';
import { parseLocal } from './faceai-backfill.rules';
import { FaceAiBackfillService } from './faceai-backfill.service';

const PNFL_A = '31501980123456';
const PNFL_B = '41203990234567';
const PNFL_C = '51504000345678';

interface StoredEvent {
  terminalId: number;
  schoolId: number;
  pnfl: string;
  serialNo: string;
  eventAt: Date;
  direction: string;
  major: number;
  minor: number;
  verifyMode: string;
  photoStatus: string;
}

/** Bazani xotirada taqlid qiladi: faqat shu servis yuboradigan 3 xil so‘rovni tushunadi. */
function fakeDataSource(initial: StoredEvent[] = []) {
  const rows: StoredEvent[] = [...initial];
  const queries: string[] = [];
  const query = jest.fn((sql: string, params: unknown[] = []) => {
    queries.push(sql);
    if (/SELECT pnfl, serialNo, eventAt/i.test(sql)) {
      const [terminalId, from, to] = params as [number, Date, Date];
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.terminalId === terminalId &&
              row.eventAt >= from &&
              row.eventAt <= to,
          )
          .map(({ pnfl, serialNo, eventAt }) => ({ pnfl, serialNo, eventAt })),
      );
    }
    if (/INSERT INTO attendance_events/i.test(sql)) {
      expect(sql).toMatch(/ON DUPLICATE KEY UPDATE id = id/);
      for (let i = 0; i < params.length; i += 10) {
        const [
          terminalId,
          schoolId,
          pnfl,
          serialNo,
          eventAt,
          direction,
          major,
          minor,
          verifyMode,
          photoStatus,
        ] = params.slice(i, i + 10) as [
          number,
          number,
          string,
          string,
          Date,
          string,
          number,
          number,
          string,
          string,
        ];
        const exists = rows.some(
          (row) =>
            row.terminalId === terminalId &&
            row.serialNo === serialNo &&
            row.eventAt.getTime() === eventAt.getTime(),
        );
        if (!exists) {
          rows.push({
            terminalId,
            schoolId,
            pnfl,
            serialNo,
            eventAt,
            direction,
            major,
            minor,
            verifyMode,
            photoStatus,
          });
        }
      }
      return Promise.resolve({});
    }
    if (/SELECT COUNT\(\*\)/i.test(sql)) {
      const [terminalId, ...serials] = params as [number, ...string[]];
      return Promise.resolve([
        {
          count: String(
            rows.filter(
              (row) =>
                row.terminalId === terminalId && serials.includes(row.serialNo),
            ).length,
          ),
        },
      ]);
    }
    return Promise.reject(new Error(`Kutilmagan so‘rov: ${sql}`));
  });
  return { rows, queries, dataSource: { query } as unknown as DataSource };
}

/** Bazada bor (push orqali kelgan) voqea: `local` — Toshkent vaqti. */
const stored = (pnfl: string, local: string, offset = 300): StoredEvent => {
  const epoch = parseLocal(local, offset) as number;
  return {
    terminalId: 7,
    schoolId: 3,
    pnfl,
    serialNo: faceAiSerial(epoch, pnfl),
    eventAt: new Date(epoch * 1000),
    direction: 'IN',
    major: 5,
    minor: 75,
    verifyMode: 'face',
    photoStatus: 'MISSING',
  };
};

let recordId = 0;
const rec = (pnfl: string, local: string, extra: Partial<FakeRecord> = {}) => ({
  id: ++recordId,
  faceId: `P${pnfl}`,
  datetime: local,
  ...extra,
});

describe('FaceAiBackfillService', () => {
  let camera: FakeCamera | undefined;
  let terminal: Terminal;
  let lock: { acquire: jest.Mock; assertOwned: jest.Mock; release: jest.Mock };
  let daily: { rebuild: jest.Mock };
  let activity: { record: jest.Mock };

  beforeAll(() => {
    // Faqat `Date` qalbaki: tarmoq taymerlari haqiqiy qoladi. Hozir: 2026-12-06 15:00 (Toshkent).
    jest.useFakeTimers({
      now: Date.parse('2026-12-06T10:00:00Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(() => {
    recordId = 0;
    lock = {
      assertOwned: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
      acquire: jest.fn(),
    };
    lock.acquire.mockImplementation(() =>
      Promise.resolve({
        assertOwned: lock.assertOwned,
        release: lock.release,
      }),
    );
    daily = { rebuild: jest.fn().mockResolvedValue({}) };
    activity = { record: jest.fn().mockResolvedValue(undefined) };
  });

  afterEach(async () => {
    await camera?.close();
    camera = undefined;
  });

  async function setup(
    records: FakeRecord[],
    existing: StoredEvent[] = [],
    options: { rejectRecords?: boolean; faceAi?: FaceAiService } = {},
  ) {
    camera = await startFakeCamera([], {
      records,
      rejectRecords: options.rejectRecords,
    });
    terminal = {
      ...camera.terminal,
      brand: 'FACEAI',
      direction: 'IN',
      isActive: true,
      archivedAt: null,
    } as unknown as Terminal;
    const db = fakeDataSource(existing);
    const service = new FaceAiBackfillService(
      {
        faceAiTerminal: jest.fn().mockResolvedValue(terminal),
      } as unknown as FaceAiSyncService,
      options.faceAi ?? new FaceAiService(),
      db.dataSource,
      lock as unknown as EventSyncTerminalLockService,
      daily as unknown as DailyAttendanceService,
      activity as unknown as EventActivityRecorder,
    );
    return { service, db };
  }

  const DAY = { from: '2026-12-05', to: '2026-12-05' };
  const CAMERA_DAY: FakeRecord[] = [
    rec(PNFL_A, '2026-12-05 07:50:00'),
    rec(PNFL_A, '2026-12-05 15:10:00'),
    rec(PNFL_B, '2026-12-05 07:55:10'),
    rec(PNFL_B, '2026-12-05 15:20:30'),
    rec(PNFL_C, '2026-12-05 08:00:00'),
  ];
  const IN_DB = [
    stored(PNFL_A, '2026-12-05 07:50:00'),
    stored(PNFL_B, '2026-12-05 07:55:10'),
    stored(PNFL_B, '2026-12-05 15:20:30'),
    stored(PNFL_A, '2026-12-05 12:00:00'), // kamerada yo‘q, boshqa voqea
  ];

  it('preview: kamerada bor, bazada yo‘qlarini sanaydi va hech narsa yozmaydi', async () => {
    const { service, db } = await setup(CAMERA_DAY, IN_DB);
    const before = db.rows.length;

    const report = await service.preview(7, DAY);

    expect(report).toMatchObject({
      terminalId: 7,
      from: '2026-12-05',
      to: '2026-12-05',
      utcOffsetMinutes: 300,
      fetched: 5,
      usable: 5,
      alreadyHave: 3,
      missing: 2,
      complete: true,
      nextFrom: null,
      applied: null,
      oldest: {
        camera: '2026-12-05 07:50:00',
        interpreted: '2026-12-05 07:50:00',
      },
      newest: {
        camera: '2026-12-05 15:20:30',
        interpreted: '2026-12-05 15:20:30',
      },
    });
    expect(report.days).toEqual([
      {
        date: '2026-12-05',
        status: 'complete',
        records: 5,
        alreadyHave: 3,
        missing: 2,
      },
    ]);
    expect(report.calibration).toMatchObject({
      status: 'verified',
      exactMatches: 3,
    });
    expect(db.rows).toHaveLength(before);
    expect(db.queries.some((sql) => /INSERT/i.test(sql))).toBe(false);
    expect(daily.rebuild).not.toHaveBeenCalled();
    expect(activity.record).not.toHaveBeenCalled();
    expect(lock.release).toHaveBeenCalledTimes(1);
    // Kameraga so‘rov: Toshkent kuni, kameraning mahalliy matni bilan.
    const request = camera!.calls.find(
      (c) => c.path === '/person/record/query/time',
    );
    expect(request?.form).toMatchObject({
      start_time: '2026-12-05 00:00:00',
      end_time: '2026-12-05 23:59:59',
      upload: '0',
    });
  });

  it('apply: yetishmayotganlarni push bilan bir xil serial bilan yozadi, davomatni qayta hisoblaydi', async () => {
    const { service, db } = await setup(CAMERA_DAY, IN_DB);

    const report = await service.apply(7, DAY);

    expect(report.applied).toEqual({
      inserted: 2,
      failed: 0,
      rebuiltDays: ['2026-12-05'],
      rebuildErrors: [],
    });
    expect(db.rows).toHaveLength(IN_DB.length + 2);

    const added = db.rows.slice(IN_DB.length);
    const aLate = parseLocal('2026-12-05 15:10:00', 300) as number;
    const cMorning = parseLocal('2026-12-05 08:00:00', 300) as number;
    expect(added).toEqual([
      {
        terminalId: 7,
        schoolId: 3,
        pnfl: PNFL_C,
        serialNo: faceAiSerial(cMorning, PNFL_C),
        eventAt: new Date(cMorning * 1000),
        direction: 'IN',
        major: 5,
        minor: 75,
        verifyMode: 'face',
        photoStatus: 'MISSING',
      },
      {
        terminalId: 7,
        schoolId: 3,
        pnfl: PNFL_A,
        serialNo: faceAiSerial(aLate, PNFL_A),
        eventAt: new Date(aLate * 1000),
        direction: 'IN',
        major: 5,
        minor: 75,
        verifyMode: 'face',
        photoStatus: 'MISSING',
      },
    ]);

    expect(daily.rebuild).toHaveBeenCalledTimes(1);
    expect(daily.rebuild).toHaveBeenCalledWith({
      schoolId: 3,
      date: '2026-12-05',
    });
    expect(activity.record).toHaveBeenCalledWith([
      expect.objectContaining({
        terminalId: 7,
        schoolId: 3,
        source: 'MANUAL_PULL',
        received: 5,
        inserted: 2,
        duplicates: 3,
        withPicture: 0,
        withoutPicture: 2,
        runs: 1,
      }),
    ]);
    expect(lock.release).toHaveBeenCalledTimes(1);

    // Qayta bosilsa — takror yozilmaydi.
    daily.rebuild.mockClear();
    const again = await service.apply(7, DAY);
    expect(again.missing).toBe(0);
    expect(again.applied).toMatchObject({ inserted: 0, rebuiltDays: [] });
    expect(db.rows).toHaveLength(IN_DB.length + 2);
    expect(daily.rebuild).not.toHaveBeenCalled();
  });

  it('push voqealari bir necha soniya farq qilsa ham ikkilanmaydi', async () => {
    const { service, db } = await setup(
      [rec(PNFL_A, '2026-12-05 07:50:01'), rec(PNFL_B, '2026-12-05 09:00:00')],
      [stored(PNFL_A, '2026-12-05 07:50:00')],
    );
    const report = await service.apply(7, DAY);
    expect(report.missing).toBe(1);
    expect(db.rows.map((row) => row.pnfl)).toEqual([PNFL_A, PNFL_B]);
  });

  it('UTC farqi noto‘g‘ri: yozmaydi va to‘g‘ri farqni taklif qiladi', async () => {
    // Kamera soati UTC da: 07:50 Toshkent = 02:50 UTC, kamera shu matnni yozadi.
    const utcRecords = [
      rec(PNFL_A, '2026-12-05 02:50:00'),
      rec(PNFL_A, '2026-12-05 10:10:00'),
      rec(PNFL_B, '2026-12-05 02:55:10'),
      rec(PNFL_B, '2026-12-05 10:20:30'),
    ];
    const pushed = [
      stored(PNFL_A, '2026-12-05 07:50:00'),
      stored(PNFL_B, '2026-12-05 07:55:10'),
      stored(PNFL_B, '2026-12-05 15:20:30'),
    ];
    const { service, db } = await setup(utcRecords, pushed);

    const preview = await service.preview(7, DAY);
    expect(preview.calibration).toMatchObject({
      status: 'mismatch',
      exactMatches: 0,
      suggestedOffsetMinutes: 0,
      shiftSeconds: 5 * 3600,
      shiftMatches: 3,
    });

    const error = await service
      .apply(7, DAY)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'TIMEZONE_MISMATCH',
      utcOffsetMinutes: 300,
      suggestedOffsetMinutes: 0,
    });
    expect(db.rows).toHaveLength(pushed.length);
    expect(lock.release).toHaveBeenCalled();

    // Taklif etilgan farq bilan: tekshiruvdan o‘tadi va faqat yetishmagan bitta voqea yoziladi.
    const fixed = await service.apply(7, { ...DAY, utcOffsetMinutes: 0 });
    expect(fixed.calibration.status).toBe('verified');
    expect(fixed.applied?.inserted).toBe(1);
    expect(db.rows.at(-1)).toMatchObject({
      pnfl: PNFL_A,
      eventAt: new Date(Date.parse('2026-12-05T10:10:00Z')),
    });
  });

  it('bazada solishtirish uchun voqea yo‘q: roziliksiz yozmaydi, rozilik bilan yozadi', async () => {
    const { service, db } = await setup(CAMERA_DAY, []);

    const preview = await service.preview(7, DAY);
    expect(preview.calibration.status).toBe('unverified');
    expect(preview.missing).toBe(5);

    const error = await service
      .apply(7, DAY)
      .catch((caught: unknown) => caught);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'TIMEZONE_UNVERIFIED',
    });
    expect(db.rows).toHaveLength(0);

    const done = await service.apply(7, { ...DAY, acceptUnverified: true });
    expect(done.applied?.inserted).toBe(5);
    expect(db.rows).toHaveLength(5);
  });

  it('kelajak vaqtiga tushgan yozuv bo‘lsa hech narsa yozmaydi', async () => {
    // Hozir 15:00 (Toshkent); 15:30 — kelajak: UTC farqi kichik qo‘yilgan yoki kamera soati oldinda.
    const { service, db } = await setup(
      [rec(PNFL_A, '2026-12-06 09:00:00'), rec(PNFL_A, '2026-12-06 15:30:00')],
      [],
    );
    const day = { from: '2026-12-06', to: '2026-12-06' };

    const preview = await service.preview(7, day);
    expect(preview.skipped.future).toBe(1);
    expect(preview.usable).toBe(1);

    const error = await service
      .apply(7, { ...day, acceptUnverified: true })
      .catch((caught: unknown) => caught);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'RECORDS_IN_FUTURE',
      future: 1,
    });
    expect(db.rows).toHaveLength(0);
  });

  it('yaroqsiz yozuvlar sababi bilan sanaladi', async () => {
    const { service } = await setup(
      [
        rec(PNFL_A, '2026-12-05 08:00:00'),
        { id: 90, faceId: '', datetime: '2026-12-05 08:01:00' },
        { id: 91, faceId: 'ABCDEF0123456789', datetime: '2026-12-05 08:02:00' },
        rec(PNFL_B, '2026-12-05 08:03:00', { recg_type: 2 }),
        rec(PNFL_B, '2026-12-05 08:xx:00'),
      ],
      [],
    );
    const report = await service.preview(7, DAY);
    expect(report.fetched).toBe(5);
    expect(report.usable).toBe(1);
    expect(report.skipped).toMatchObject({
      notPnfl: 2,
      notRecognized: 1,
      badTime: 1,
    });
    expect(report.skippedTypes).toEqual([2]);
  });

  it('kamerada hech narsa bo‘lmasa — bo‘sh hisobot, apply hech narsa qilmaydi', async () => {
    const { service, db } = await setup([], []);
    const report = await service.apply(7, DAY);
    expect(report).toMatchObject({
      fetched: 0,
      missing: 0,
      complete: true,
      applied: { inserted: 0, failed: 0 },
    });
    expect(report.oldest).toBeNull();
    expect(db.rows).toHaveLength(0);
    expect(activity.record).not.toHaveBeenCalled();
  });

  it('bir necha kun: har kun alohida, to‘liq o‘qilmagan kundan davom ettirish ko‘rsatiladi', async () => {
    // Ikkinchi kun vaqt yetmagani uchun to‘liq o‘qilmagandek ko‘rsatadi.
    class SecondDayPartial extends FaceAiService {
      private calls = 0;
      override async listRecords(
        ...args: Parameters<FaceAiService['listRecords']>
      ) {
        const list = await super.listRecords(...args);
        return ++this.calls === 2 ? { ...list, complete: false } : list;
      }
    }
    const { service } = await setup(
      [
        rec(PNFL_A, '2026-12-04 08:00:00'),
        rec(PNFL_A, '2026-12-05 08:00:00'),
        rec(PNFL_B, '2026-12-05 08:01:00'),
      ],
      [],
      { faceAi: new SecondDayPartial() },
    );

    const report = await service.preview(7, {
      from: '2026-12-04',
      to: '2026-12-05',
    });
    expect(report.days.map((d) => [d.date, d.status, d.records])).toEqual([
      ['2026-12-04', 'complete', 1],
      ['2026-12-05', 'partial', 2],
    ]);
    expect(report.complete).toBe(false);
    expect(report.nextFrom).toBe('2026-12-05');
  });

  it('kamera rad etsa — BadGateway, qulf bo‘shatiladi, bazaga tegilmaydi', async () => {
    const { service, db } = await setup([], [], { rejectRecords: true });
    const error = await service
      .apply(7, DAY)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toContain('no access');
    expect(db.queries).toHaveLength(0);
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('terminal band bo‘lsa (qulf olinmadi) — kameraga ham, bazaga ham tegilmaydi', async () => {
    const { service, db } = await setup(CAMERA_DAY, []);
    lock.acquire.mockRejectedValueOnce(new ConflictException('band'));
    await expect(service.preview(7, DAY)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(camera!.calls).toHaveLength(0);
    expect(db.queries).toHaveLength(0);
  });

  it('davomatni qayta hisoblash xatosi voqealar yozilganini bekor qilmaydi', async () => {
    const { service, db } = await setup(CAMERA_DAY, IN_DB);
    daily.rebuild.mockRejectedValueOnce(new Error('maktab topilmadi'));

    const report = await service.apply(7, DAY);

    expect(report.applied).toMatchObject({
      inserted: 2,
      rebuiltDays: [],
      rebuildErrors: [{ date: '2026-12-05', message: 'maktab topilmadi' }],
    });
    expect(db.rows).toHaveLength(IN_DB.length + 2);
  });

  it('noto‘g‘ri kirishni rad etadi (kameraga murojaat qilinmaydi)', async () => {
    const { service } = await setup([], []);
    const bad = async (
      input: Parameters<FaceAiBackfillService['preview']>[1],
    ) => service.preview(7, input).catch((caught: unknown) => caught);

    for (const input of [
      { from: '2026-12-05', to: '2026-12-04' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '2026-12-05', to: '2026-12-07' }, // kelajak
      { from: '2026-11-01', to: '2026-12-05' }, // 15 kundan ko‘p
      { ...DAY, utcOffsetMinutes: 310 }, // 15 ga karrali emas
      { ...DAY, utcOffsetMinutes: 900 },
      { ...DAY, utcOffsetMinutes: -750 },
      { ...DAY, utcOffsetMinutes: 1.5 },
    ]) {
      expect(await bad(input)).toBeInstanceOf(BadRequestException);
    }
    expect(camera!.calls).toHaveLength(0);
    // Qulf ham olinmagan bo‘lishi shart emas, lekin olingan bo‘lsa albatta bo‘shatilgan.
    expect(lock.release).toHaveBeenCalledTimes(lock.acquire.mock.calls.length);
  });
});
