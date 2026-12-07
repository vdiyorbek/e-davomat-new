import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import type { Writable } from 'node:stream';

import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { DailyAttendanceReadService } from './daily-attendance-read.service';
import { GetDailyAttendanceQueryDto } from './dto/get-daily-attendance-query.dto';
import { MembershipType } from '../school-memberships/school-membership.entity';
export interface ExportRunOptions {
  onProgress?: (done: number, total: number | null) => void;
  isCancelled?: () => Promise<boolean> | boolean;
}

const BATCH_SIZE = 250;
const MAX_RANGE_DAYS = 31;
const MAX_ROWS = 600_000;

function todayInTashkent(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(
    new Date(),
  );
}

function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

const STATUS_LABELS: Record<string, string> = {
  inside: 'Kelgan',
  left: 'Ketgan',
  excused: 'Sababli',
  absent: 'Kelmagan',
  anomaly: 'Tekshirish kerak',
  day_off: 'Dam olish kuni',
  unconfigured: 'Jadval sozlanmagan',
  no_data: 'Ma’lumot yo‘q',
  conflict: 'Kalendar ziddiyati',
};

const REASON_LABELS: Record<string, string> = {
  ILLNESS: 'Sog‘lig‘i sababli',
  OLYMPIAD: 'Olimpiada',
  FAMILY: 'Oilaviy sabab',
  OTHER: 'Boshqa',
};

function formatTime(value: string | Date | null): string {
  if (!value) return '';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat('uz-UZ', {
    timeZone: 'Asia/Tashkent',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

// Excel kataklarida formulaga aylanib ketmasligi uchun.
function safeText(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

@Injectable()
export class DailyAttendanceExportService {
  constructor(private readonly readService: DailyAttendanceReadService) {}

  /** So‘rovni tekshiradi va hajmni baholaydi (fayl yozilmaydi). */
  async prepare(
    query: GetDailyAttendanceQueryDto,
    user: AuthenticatedUser,
    membershipType: MembershipType = MembershipType.STUDENT,
  ) {
    // Davr: `date` — boshi, `dateTo` — oxiri (bo‘lmasa bitta kun).
    const dateTo = query.dateTo ?? query.date;
    if (dateTo < query.date)
      throw new BadRequestException(
        'Davr oxiri davr boshidan oldin bo‘lmasligi kerak',
      );
    if (dateTo > todayInTashkent())
      throw new BadRequestException(
        'Kelajakdagi kunlar uchun eksport qilib bo‘lmaydi',
      );
    const dates = enumerateDates(query.date, dateTo);
    if (dates.length > MAX_RANGE_DAYS)
      throw new BadRequestException(
        `Davr ${MAX_RANGE_DAYS} kundan oshmasligi kerak`,
      );

    // Pagination foydalanuvchi tanlovidan mustaqil.
    const firstBatch = await this.readService.findAll(
      { ...query, date: dates[0], page: 1, limit: BATCH_SIZE },
      user,
      membershipType,
    );
    if (firstBatch.total * dates.length > MAX_ROWS)
      throw new BadRequestException(
        `Qatorlar juda ko‘p (~${firstBatch.total * dates.length}). Davrni qisqartiring yoki viloyat/tuman/maktab bo‘yicha filtrlang.`,
      );

    return {
      dates,
      dateTo,
      firstBatch,
      estimatedRows: firstBatch.total * dates.length,
    };
  }

  /** Oddiy (to‘g‘ridan-to‘g‘ri) yuklab olish. */
  async exportExcel(
    query: GetDailyAttendanceQueryDto,
    user: AuthenticatedUser,
    response: Response,
    options: {
      membershipType?: MembershipType;
      filenamePrefix?: string;
    } = {},
  ): Promise<void> {
    const membershipType = options.membershipType ?? MembershipType.STUDENT;
    const filenamePrefix = options.filenamePrefix ?? 'davomat';
    const prepared = await this.prepare(query, user, membershipType);
    const { dates, dateTo } = prepared;

    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );

    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filenamePrefix}-${dates.length > 1 ? `${query.date}_${dateTo}` : query.date}.xlsx"`,
    );

    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      await this.write(response, prepared, query, user, membershipType);
    } catch (error: unknown) {
      if (response.headersSent) {
        response.destroy(error instanceof Error ? error : undefined);
        return;
      }

      throw error;
    }
  }

  /** Faylga (yoki javobga) Excel yozadi. */
  async write(
    stream: Writable,
    prepared: Awaited<ReturnType<DailyAttendanceExportService['prepare']>>,
    query: GetDailyAttendanceQueryDto,
    user: AuthenticatedUser,
    membershipType: MembershipType,
    options: ExportRunOptions = {},
  ): Promise<void> {
    const isTeacher = membershipType === MembershipType.TEACHER;
    const { dates, firstBatch, estimatedRows } = prepared;
    {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        stream,
        useStyles: true,
        useSharedStrings: false,
      });

      let sheetIndex = 0;
      let sheetRows = 0;

      function createSheet() {
        sheetIndex++;

        const sheet = workbook.addWorksheet(
          sheetIndex === 1 ? 'Davomat' : `Davomat ${sheetIndex}`,
        );

        sheet.columns = [
          { header: '№', key: 'number', width: 9 },
          { header: 'Sana', key: 'date', width: 16 },
          { header: 'Viloyat', key: 'region', width: 24 },
          { header: 'Tuman', key: 'district', width: 24 },
          { header: 'Maktab', key: 'school', width: 27 },

          ...(!isTeacher
            ? [{ header: 'Sinf', key: 'className', width: 15 }]
            : []),

          { header: 'F.I.Sh.', key: 'fullName', width: 45 },
          { header: 'Kirish', key: 'firstIn', width: 18 },
          { header: 'Chiqish', key: 'lastOut', width: 18 },
          {
            header: isTeacher ? 'Birinchi dars' : 'Dars boshlanishi',
            key: 'expectedStart',
            width: 16,
          },
          { header: 'Kechikish (daq)', key: 'lateMinutes', width: 16 },
          { header: 'Holat', key: 'status', width: 26 },

          ...(!isTeacher
            ? [{ header: 'Sabab', key: 'reason', width: 26 }]
            : []),
        ];

        sheet.getRow(1).font = { bold: true };
        sheet.getRow(1).commit();

        sheetRows = 0;

        return sheet;
      }

      let sheet = createSheet();
      let exported = 0;

      for (let dayIndex = 0; dayIndex < dates.length; dayIndex++) {
        let page = 1;
        let dayExported = 0;
        let batch =
          dayIndex === 0
            ? firstBatch
            : await this.readService.findAll(
                { ...query, date: dates[dayIndex], page: 1, limit: BATCH_SIZE },
                user,
                membershipType,
              );

        while (batch.data.length > 0) {
          if (stream.destroyed || (await options.isCancelled?.())) return;

          for (const item of batch.data) {
            // Excel varag‘ining maksimal qator chegarasi.
            if (sheetRows >= 1_048_575) {
              sheet.commit();
              sheet = createSheet();
            }

            const fullName = item.person
              ? [
                  item.person.lastName,
                  item.person.firstName,
                  item.person.middleName,
                ]
                  .filter(Boolean)
                  .join(' ')
              : '';

            sheet
              .addRow({
                number: ++exported,
                date: item.date,
                region: safeText(item.region.name),
                district: safeText(item.district.name),
                school: safeText(item.school.name),
                className: safeText(item.className ?? ''),
                fullName: safeText(fullName),
                firstIn: formatTime(item.firstInTime),
                lastOut: formatTime(item.lastOutTime),
                expectedStart: item.expectedStart ?? '',
                // Faqat chegaradan oshgan kechikish ko‘rsatiladi.
                lateMinutes: item.isLate ? item.lateMinutes : '',
                status:
                  STATUS_LABELS[item.attendanceStatus] ?? item.attendanceStatus,
                reason: item.excuseReason
                  ? (REASON_LABELS[item.excuseReason] ?? '')
                  : '',
              })
              .commit();

            sheetRows++;
            dayExported++;
          }
          options.onProgress?.(exported, estimatedRows);

          if (dayExported >= batch.total) break;

          page++;

          batch = await this.readService.findAll(
            { ...query, date: dates[dayIndex], page, limit: BATCH_SIZE },
            user,
            membershipType,
          );
        }
      }

      sheet.commit();
      await workbook.commit();
    }
  }
}
