import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { EventPhotoStatus } from '../attendance-events/enums/event-photo-status.enum';
import { EventSyncTerminalLockService } from '../attendance-events/event-sync-terminal-lock.service';
import { DailyAttendanceService } from '../daily-attendance/daily-attendance.service';
import { EventActivityRecorder } from '../event-activity/event-activity.recorder';
import { tashkentDate } from '../hikvision-push/hikvision-push.types';
import { FaceAiSyncService } from '../terminals/faceai-sync.service';
import { FaceAiService, type FaceAiRecord } from '../terminals/faceai.service';
import type { Terminal } from '../terminals/terminal.entity';
import {
  DEFAULT_UTC_OFFSET_MINUTES,
  MAX_UTC_OFFSET_MINUTES,
  MIN_UTC_OFFSET_MINUTES,
  calibrate,
  daysBetween,
  formatLocal,
  hasNearby,
  isCalendarDate,
  normalizeRecords,
  tashkentDayBounds,
  type Calibration,
  type EpochsByPnfl,
  type NormalizedEvent,
  type SkippedCounts,
} from './faceai-backfill.rules';

export const FACEAI_BACKFILL_CONFIRM = 'BACKFILL_FACEAI_EVENTS';
/** Bir chaqiruvda ko‘pi bilan shuncha kun (xotira va kamera yuki uchun). */
export const FACEAI_BACKFILL_MAX_DAYS = 14;

/** Kameradan yozuv o‘qishga ajratilgan umumiy vaqt: nginx/brauzer so‘rov vaqtidan oldin tugashi uchun. */
const FETCH_DEADLINE_MS = 40_000;
const MAX_RECORDS_PER_RUN = 30_000;
const INSERT_CHUNK = 200;
const LOOKUP_CHUNK = 500;
const DB_PADDING_SECONDS = 24 * 3600;
/** Hikvision yuz hodisasi bilan bir xil kodlar (push parseri ham shuni yozadi). */
const EVENT_MAJOR = 5;
const EVENT_MINOR = 75;

export interface FaceAiBackfillInput {
  /** Toshkent sanasi, `YYYY-MM-DD`. */
  from: string;
  to: string;
  /** Kamera mahalliy vaqtining UTC dan farqi (daqiqa). Standart: 300 (UTC+5). */
  utcOffsetMinutes?: number;
}

export interface FaceAiBackfillApplyInput extends FaceAiBackfillInput {
  /** Vaqt zonasi bazadagi voqealar bilan tekshirilmagan bo‘lsa ham yozishga rozilik. */
  acceptUnverified?: boolean;
}

export interface FaceAiBackfillDay {
  /** Toshkent sanasi. */
  date: string;
  /** `partial` — vaqt yetmadi yoki yozuvlar soni chegaradan oshdi; `pending` — hali o‘qilmadi. */
  status: 'complete' | 'partial' | 'pending';
  /** Tizim voqeasiga aylangan yozuvlar. */
  records: number;
  alreadyHave: number;
  missing: number;
}

export interface FaceAiBackfillEdge {
  /** Kameraning o‘zi yozgan matn. */
  camera: string;
  /** Biz o‘qigan vaqt (Toshkent). */
  interpreted: string;
}

export interface FaceAiBackfillApplied {
  inserted: number;
  /** Yozishga urinilgan, lekin bazada ko‘rinmagan yozuvlar. */
  failed: number;
  rebuiltDays: string[];
  rebuildErrors: Array<{ date: string; message: string }>;
}

export interface FaceAiBackfillReport {
  terminalId: number;
  generatedAt: string;
  from: string;
  to: string;
  utcOffsetMinutes: number;
  /** Kameradan olingan yozuvlar soni. */
  fetched: number;
  /** Shundan tizim voqeasiga aylanganlari (takrorsiz). */
  usable: number;
  alreadyHave: number;
  missing: number;
  skipped: SkippedCounts;
  /** O‘tkazib yuborilgan `recg_type` qiymatlari. */
  skippedTypes: number[];
  days: FaceAiBackfillDay[];
  /** Hamma kun to‘liq o‘qildimi. */
  complete: boolean;
  /** To‘liq o‘qilmagan birinchi kun: shundan davom ettiring. */
  nextFrom: string | null;
  oldest: FaceAiBackfillEdge | null;
  newest: FaceAiBackfillEdge | null;
  calibration: Calibration;
  applied: FaceAiBackfillApplied | null;
}

interface Inspection {
  terminal: Terminal;
  report: FaceAiBackfillReport;
  missing: NormalizedEvent[];
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Noma’lum xatolik';

/**
 * FaceAI kamerasi xotirasidagi kirish-chiqish yozuvlaridan tizimga tushmay qolganlarini tiklaydi
 * (server o‘chiq turgan, push yetib bormagan vaqtlar). Kameradan hech narsa o‘chirilmaydi va o‘zgartirilmaydi.
 *
 * Xavfsizlik: yozuv vaqti kameraning mahalliy soati bo‘yicha matn, push esa unix vaqt. Ikkalasi bir xil voqeani
 * bir xil serial bilan yozishi uchun UTC farqi to‘g‘ri bo‘lishi shart. Shuning uchun avval bazadagi push voqealari
 * bilan solishtiriladi; mos kelmasa yozish rad etiladi.
 */
@Injectable()
export class FaceAiBackfillService {
  private readonly logger = new Logger(FaceAiBackfillService.name);

  constructor(
    private readonly faceAiSync: FaceAiSyncService,
    private readonly faceAi: FaceAiService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly lock: EventSyncTerminalLockService,
    private readonly daily: DailyAttendanceService,
    private readonly activity: EventActivityRecorder,
  ) {}

  /** Faqat o‘qiydi: kamerada nechta yozuv bor, shundan nechtasi bazada yo‘q va vaqt zonasi to‘g‘rimi. */
  async preview(
    terminalId: number,
    input: FaceAiBackfillInput,
  ): Promise<FaceAiBackfillReport> {
    const lease = await this.lock.acquire(terminalId);
    try {
      return (await this.inspect(terminalId, input, () => lease.assertOwned()))
        .report;
    } finally {
      await lease.release();
    }
  }

  /** Bazada yo‘q yozuvlarni voqea sifatida qo‘shadi va ta’sirlangan kunlar davomatini qayta hisoblaydi. */
  async apply(
    terminalId: number,
    input: FaceAiBackfillApplyInput,
  ): Promise<FaceAiBackfillReport> {
    const lease = await this.lock.acquire(terminalId);
    try {
      const assertOwned = () => lease.assertOwned();
      const { terminal, report, missing } = await this.inspect(
        terminalId,
        input,
        assertOwned,
      );

      if (missing.length === 0) {
        report.applied = {
          inserted: 0,
          failed: 0,
          rebuiltDays: [],
          rebuildErrors: [],
        };
        return report;
      }

      this.assertSafeToWrite(report, input.acceptUnverified === true);

      await assertOwned();
      report.applied = await this.write(terminal, missing, assertOwned);

      await this.activity.record([
        {
          terminalId: terminal.id,
          schoolId: terminal.schoolId,
          source: 'MANUAL_PULL',
          received: report.fetched,
          inserted: report.applied.inserted,
          duplicates: report.alreadyHave,
          withPicture: 0,
          withoutPicture: report.applied.inserted,
          runs: 1,
        },
      ]);
      this.logger.warn(
        `FaceAI terminal ${terminal.id} (${terminal.name}): voqealar tiklandi ${report.from}…${report.to}, ` +
          `UTC${this.formatOffset(report.utcOffsetMinutes)}: kameradan=${report.fetched}, ` +
          `bazada bor edi=${report.alreadyHave}, qo‘shildi=${report.applied.inserted}, ` +
          `qo‘shilmadi=${report.applied.failed}, vaqt zonasi=${report.calibration.status}`,
      );
      return report;
    } finally {
      await lease.release();
    }
  }

  private formatOffset(minutes: number): string {
    const sign = minutes < 0 ? '-' : '+';
    const abs = Math.abs(minutes);
    return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  }

  /** Yozishdan oldingi to‘siqlar: noto‘g‘ri vaqt zonasi bilan voqealar bazaga tushmasligi kerak. */
  private assertSafeToWrite(
    report: FaceAiBackfillReport,
    acceptUnverified: boolean,
  ): void {
    if (report.skipped.future > 0) {
      throw new ConflictException({
        code: 'RECORDS_IN_FUTURE',
        message: `${report.skipped.future} ta yozuv kelajak vaqtiga tushdi: kameraning UTC farqi yoki soati noto‘g‘ri. Hech narsa yozilmadi.`,
        future: report.skipped.future,
      });
    }
    if (report.calibration.status === 'mismatch') {
      throw new ConflictException({
        code: 'TIMEZONE_MISMATCH',
        message:
          'Kamera vaqti bazadagi voqealar bilan mos kelmayapti: UTC farqi noto‘g‘ri. Hech narsa yozilmadi.',
        utcOffsetMinutes: report.utcOffsetMinutes,
        suggestedOffsetMinutes: report.calibration.suggestedOffsetMinutes,
      });
    }
    if (report.calibration.status === 'unverified' && !acceptUnverified) {
      throw new ConflictException({
        code: 'TIMEZONE_UNVERIFIED',
        message:
          'Vaqt zonasini bazadagi voqealar bilan tekshirib bo‘lmadi (mos voqea topilmadi). Aniq ishonchingiz komil bo‘lsagina davom eting.',
        utcOffsetMinutes: report.utcOffsetMinutes,
      });
    }
  }

  private validate(input: FaceAiBackfillInput): {
    days: string[];
    utcOffsetMinutes: number;
  } {
    if (!isCalendarDate(input.from) || !isCalendarDate(input.to)) {
      throw new BadRequestException('Sana noto‘g‘ri');
    }
    if (input.from > input.to) {
      throw new BadRequestException('Boshlanish sanasi tugash sanasidan keyin');
    }
    if (input.to > tashkentDate(new Date())) {
      throw new BadRequestException('Kelajak sanasini tanlab bo‘lmaydi');
    }
    const days = daysBetween(input.from, input.to);
    if (days.length > FACEAI_BACKFILL_MAX_DAYS) {
      throw new BadRequestException(
        `Bir marta ko‘pi bilan ${FACEAI_BACKFILL_MAX_DAYS} kun olinadi`,
      );
    }

    const utcOffsetMinutes =
      input.utcOffsetMinutes ?? DEFAULT_UTC_OFFSET_MINUTES;
    if (
      !Number.isInteger(utcOffsetMinutes) ||
      utcOffsetMinutes % 15 !== 0 ||
      utcOffsetMinutes < MIN_UTC_OFFSET_MINUTES ||
      utcOffsetMinutes > MAX_UTC_OFFSET_MINUTES
    ) {
      throw new BadRequestException('UTC farqi noto‘g‘ri');
    }
    return { days, utcOffsetMinutes };
  }

  /** Kamerani va bazani solishtiradi (hech narsa yozmaydi). */
  private async inspect(
    terminalId: number,
    input: FaceAiBackfillInput,
    assertOwned: () => Promise<void>,
  ): Promise<Inspection> {
    const { days, utcOffsetMinutes } = this.validate(input);
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);

    const fetchedRecords: FaceAiRecord[] = [];
    const dayStatus = new Map<string, FaceAiBackfillDay['status']>();
    const deadline = Date.now() + FETCH_DEADLINE_MS;

    try {
      for (const date of days) {
        const remaining = deadline - Date.now();
        if (remaining <= 0 || fetchedRecords.length >= MAX_RECORDS_PER_RUN) {
          dayStatus.set(date, 'pending');
          continue;
        }
        const bounds = tashkentDayBounds(date);
        const list = await this.faceAi.listRecords(
          terminal,
          {
            start: formatLocal(bounds.start, utcOffsetMinutes),
            end: formatLocal(bounds.end, utcOffsetMinutes),
          },
          {
            deadlineMs: remaining,
            maxRecords: MAX_RECORDS_PER_RUN - fetchedRecords.length,
          },
        );
        fetchedRecords.push(...list.records);
        dayStatus.set(date, list.complete ? 'complete' : 'partial');
        await assertOwned();
      }
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      if (error instanceof Error && error.message === 'EVENT_SYNC_LOCK_LOST') {
        throw new ConflictException({
          code: 'TERMINAL_BUSY',
          message: 'Terminal qulfi yo‘qoldi, qaytadan urinib ko‘ring',
        });
      }
      throw new BadGatewayException(
        `Kameradan yozuvlarni o‘qib bo‘lmadi: ${errorText(error)}`,
      );
    }

    const rangeStart = tashkentDayBounds(days[0]).start;
    const rangeEnd = tashkentDayBounds(days[days.length - 1]).end;
    const normalized = normalizeRecords(fetchedRecords, {
      utcOffsetMinutes,
      now: Date.now(),
      rangeStart,
      rangeEnd,
    });

    const existing = await this.loadExisting(
      terminal.id,
      rangeStart - DB_PADDING_SECONDS,
      rangeEnd + DB_PADDING_SECONDS,
    );

    const missing: NormalizedEvent[] = [];
    const perDay = new Map<string, { records: number; have: number }>();
    for (const event of normalized.events) {
      const stat = perDay.get(event.date) ?? { records: 0, have: 0 };
      stat.records++;
      const have =
        existing.serials.has(event.serial) ||
        hasNearby(existing.byPnfl.get(event.pnfl), event.epoch);
      if (have) stat.have++;
      else missing.push(event);
      perDay.set(event.date, stat);
    }
    missing.sort((a, b) => a.epoch - b.epoch);

    const sorted = [...normalized.events].sort((a, b) => a.epoch - b.epoch);
    const edge = (event: NormalizedEvent | undefined) =>
      event
        ? {
            camera: event.cameraText,
            interpreted: formatLocal(event.epoch, DEFAULT_UTC_OFFSET_MINUTES),
          }
        : null;

    const reportDays: FaceAiBackfillDay[] = days.map((date) => {
      const stat = perDay.get(date) ?? { records: 0, have: 0 };
      return {
        date,
        status: dayStatus.get(date) ?? 'pending',
        records: stat.records,
        alreadyHave: stat.have,
        missing: stat.records - stat.have,
      };
    });
    const firstOpen = reportDays.find((day) => day.status !== 'complete');

    const report: FaceAiBackfillReport = {
      terminalId: terminal.id,
      generatedAt: new Date().toISOString(),
      from: input.from,
      to: input.to,
      utcOffsetMinutes,
      fetched: fetchedRecords.length,
      usable: normalized.events.length,
      alreadyHave: normalized.events.length - missing.length,
      missing: missing.length,
      skipped: normalized.skipped,
      skippedTypes: normalized.skippedTypes,
      days: reportDays,
      complete: !firstOpen,
      nextFrom: firstOpen?.date ?? null,
      oldest: edge(sorted[0]),
      newest: edge(sorted[sorted.length - 1]),
      calibration: calibrate(
        normalized.events,
        existing.byPnfl,
        utcOffsetMinutes,
      ),
      applied: null,
    };
    return { terminal, report, missing };
  }

  /** Terminalning shu oraliqdagi bazadagi voqealari: serial va shaxs bo‘yicha vaqtlar. */
  private async loadExisting(
    terminalId: number,
    fromEpoch: number,
    toEpoch: number,
  ): Promise<{ serials: Set<string>; byPnfl: EpochsByPnfl }> {
    const rows = await this.dataSource.query<
      Array<{ pnfl: string; serialNo: string | number; eventAt: Date }>
    >(
      `SELECT pnfl, serialNo, eventAt
         FROM attendance_events
        WHERE terminalId = ? AND eventAt >= ? AND eventAt <= ?`,
      [terminalId, new Date(fromEpoch * 1000), new Date(toEpoch * 1000)],
    );

    const serials = new Set<string>();
    const byPnfl: EpochsByPnfl = new Map();
    for (const row of rows) {
      serials.add(String(row.serialNo));
      const pnfl = String(row.pnfl);
      const epochs = byPnfl.get(pnfl) ?? new Set<number>();
      epochs.add(Math.floor(new Date(row.eventAt).getTime() / 1000));
      byPnfl.set(pnfl, epochs);
    }
    return { serials, byPnfl };
  }

  private async write(
    terminal: Terminal,
    events: NormalizedEvent[],
    assertOwned: () => Promise<void>,
  ): Promise<FaceAiBackfillApplied> {
    for (let i = 0; i < events.length; i += INSERT_CHUNK) {
      await assertOwned();
      const chunk = events.slice(i, i + INSERT_CHUNK);
      const params: unknown[] = [];
      for (const event of chunk) {
        params.push(
          terminal.id,
          terminal.schoolId,
          event.pnfl,
          event.serial,
          new Date(event.epoch * 1000),
          terminal.direction,
          EVENT_MAJOR,
          EVENT_MINOR,
          'face',
          EventPhotoStatus.MISSING,
        );
      }
      // Takroriy kalit bo‘lsa (push o‘rtada yozib qo‘ygan) hech narsa o‘zgarmaydi; boshqa xatolar yashirilmaydi.
      await this.dataSource.query(
        `INSERT INTO attendance_events
           (terminalId, schoolId, pnfl, serialNo, eventAt, direction, major, minor,
            verifyMode, sourcePictureUrl, photoPath, photoStatus, photoAttempts,
            photoLastAttemptAt)
         VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, NULL)').join(', ')}
         ON DUPLICATE KEY UPDATE id = id`,
        params,
      );
    }

    // Yozilganini bazadan tekshiramiz (affectedRows ga tayanmaymiz).
    let saved = 0;
    for (let i = 0; i < events.length; i += LOOKUP_CHUNK) {
      const serials = events.slice(i, i + LOOKUP_CHUNK).map((e) => e.serial);
      const rows = await this.dataSource.query<Array<{ count: string }>>(
        `SELECT COUNT(*) AS count FROM attendance_events
          WHERE terminalId = ? AND serialNo IN (${serials.map(() => '?').join(', ')})`,
        [terminal.id, ...serials],
      );
      saved += Number(rows[0]?.count ?? 0);
    }

    const rebuiltDays: string[] = [];
    const rebuildErrors: FaceAiBackfillApplied['rebuildErrors'] = [];
    for (const date of [...new Set(events.map((e) => e.date))].sort()) {
      try {
        await this.daily.rebuild({ schoolId: terminal.schoolId, date });
        rebuiltDays.push(date);
      } catch (error: unknown) {
        rebuildErrors.push({ date, message: errorText(error).slice(0, 300) });
        this.logger.warn(
          `FaceAI terminal ${terminal.id}, ${date}: davomatni qayta hisoblab bo‘lmadi: ${errorText(error)}`,
        );
      }
    }

    return {
      inserted: saved,
      failed: Math.max(0, events.length - saved),
      rebuiltDays,
      rebuildErrors,
    };
  }
}
