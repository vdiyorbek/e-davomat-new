import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import type { Writable } from 'node:stream';
import { DataSource, In } from 'typeorm';

import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { Person } from '../persons/person.entity';
import {
  MembershipType,
  SchoolMembership,
} from '../school-memberships/school-membership.entity';
import { AttendanceExcuseStatus } from '../attendance-excuses/attendance-excuse.entity';
import {
  CalendarResolverService,
  attendanceCalendarKey,
} from '../attendance-calendar/calendar-resolver.service';
import { assumeWorkDay } from './assumed-work-day';
import type { ExportRunOptions } from './daily-attendance-export.service';
import { DailyAttendanceReadService } from './daily-attendance-read.service';
import { GetAttendancePeriodQueryDto } from './dto/get-attendance-period-query.dto';
import {
  loadClassStarts,
  loadLateThresholds,
  loadTeacherFirstLessons,
  minutesAfterStart,
} from './lateness';

const MAX_RANGE_DAYS = 31;
const MAX_EXPORT_PEOPLE = 100_000;
const EXPORT_BATCH = 250;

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

export interface PeriodCell {
  kind: 'present' | 'late' | 'absent' | 'excused' | 'off';
  at: Date | null;
  late: number;
}

/**
 * Tanlangan davr uchun har bir shaxs bo‘yicha jamlama: nechta kun kelgan,
 * kelmagan, sababli, nechta kun va jami necha daqiqa kechikkan.
 */
@Injectable()
export class DailyAttendancePeriodService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly readService: DailyAttendanceReadService,
    private readonly calendarResolver: CalendarResolverService,
  ) {}

  private validate(query: GetAttendancePeriodQueryDto) {
    const from = query.date;
    const to = query.dateTo;
    if (to < from)
      throw new BadRequestException(
        'Davr oxiri davr boshidan oldin bo‘lmasligi kerak',
      );
    if (to > todayInTashkent())
      throw new BadRequestException(
        'Kelajakdagi kunlar uchun ko‘rib bo‘lmaydi',
      );
    const dates = enumerateDates(from, to);
    if (dates.length > MAX_RANGE_DAYS)
      throw new BadRequestException(
        `Davr ${MAX_RANGE_DAYS} kundan oshmasligi kerak`,
      );
    return { from, to, dates };
  }

  async summarize(
    query: GetAttendancePeriodQueryDto,
    user: AuthenticatedUser,
    membershipType: MembershipType,
  ) {
    const { to, dates } = this.validate(query);
    // Holat filtri bitta kunga xos — davr rejimida qo‘llanmaydi.
    const base = await this.readService.filteredQuery(
      { ...query, attendanceStatus: undefined },
      user,
      membershipType,
      to,
    );

    const total = Number(
      (
        await base
          .clone()
          .select('COUNT(DISTINCT daily.pnfl, daily.schoolId)', 'total')
          .getRawOne<{ total: string }>()
      )?.total ?? 0,
    );

    const pairs = await base
      .clone()
      .select('daily.pnfl', 'pnfl')
      .addSelect('daily.schoolId', 'schoolId')
      .groupBy('daily.schoolId')
      .addGroupBy('daily.pnfl')
      .orderBy('daily.schoolId', 'ASC')
      .addOrderBy('daily.pnfl', 'ASC')
      .offset((query.page - 1) * query.limit)
      .limit(query.limit)
      .getRawMany<{ pnfl: string; schoolId: number | string }>();

    const result = {
      data: [] as unknown[],
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      from: dates[0],
      to,
      days: dates.length,
    };
    if (pairs.length === 0) return result;
    result.data = await this.computeRows(pairs, dates, membershipType);
    return result;
  }

  private async computeRows(
    pairs: { pnfl: string; schoolId: number | string }[],
    dates: string[],
    membershipType: MembershipType,
  ) {
    const from = dates[0];
    const to = dates[dates.length - 1];
    const isStudent = membershipType === MembershipType.STUDENT;
    const pnfls = [...new Set(pairs.map((p) => p.pnfl))];
    const schoolIds = [...new Set(pairs.map((p) => Number(p.schoolId)))];

    const [persons, rows, memberships, excuses, arrivals, thresholds, schools] =
      await Promise.all([
        this.dataSource.getRepository(Person).find({
          where: { pnfl: In(pnfls) },
          select: {
            id: true,
            pnfl: true,
            firstName: true,
            lastName: true,
            middleName: true,
          },
        }),
        this.dataSource.query<
          {
            pnfl: string;
            schoolId: number;
            date: string;
            firstInTime: Date | null;
            lastOutTime: Date | null;
          }[]
        >(
          `SELECT pnfl, schoolId, DATE_FORMAT(date, '%Y-%m-%d') AS date, firstInTime, lastOutTime
             FROM daily_attendance
            WHERE membershipType = ? AND date BETWEEN ? AND ?
              AND pnfl IN (${pnfls.map(() => '?').join(',')})
              AND schoolId IN (${schoolIds.map(() => '?').join(',')})`,
          [membershipType, from, to, ...pnfls, ...schoolIds],
        ),
        this.dataSource
          .getRepository(SchoolMembership)
          .createQueryBuilder('m')
          .innerJoinAndSelect('m.person', 'person')
          .leftJoinAndSelect('m.schoolClass', 'schoolClass')
          .where('person.pnfl IN (:...pnfls)', { pnfls })
          .andWhere('m.schoolId IN (:...schoolIds)', { schoolIds })
          .andWhere('m.type = :membershipType', { membershipType })
          .andWhere('m.startDate <= :to', { to })
          .andWhere('(m.endDate IS NULL OR m.endDate > :from)', { from })
          .orderBy('m.startDate', 'DESC')
          .addOrderBy('m.id', 'DESC')
          .getMany(),
        this.dataSource.query<
          {
            personId: number;
            schoolId: number;
            startDate: string;
            endDate: string;
          }[]
        >(
          `SELECT personId, schoolId, DATE_FORMAT(startDate, '%Y-%m-%d') AS startDate,
                  DATE_FORMAT(endDate, '%Y-%m-%d') AS endDate
             FROM attendance_excuses
            WHERE membershipType = ? AND status = ? AND startDate <= ? AND endDate >= ?
              AND schoolId IN (${schoolIds.map(() => '?').join(',')})`,
          [
            membershipType,
            AttendanceExcuseStatus.ACTIVE,
            to,
            from,
            ...schoolIds,
          ],
        ),
        this.dataSource.query<{ schoolId: number; date: string }[]>(
          `SELECT DISTINCT schoolId, DATE_FORMAT(date, '%Y-%m-%d') AS date
             FROM daily_attendance
            WHERE firstInTime IS NOT NULL AND date BETWEEN ? AND ?
              AND schoolId IN (${schoolIds.map(() => '?').join(',')})`,
          [from, to, ...schoolIds],
        ),
        loadLateThresholds(this.dataSource, schoolIds),
        this.dataSource.query<
          {
            id: number;
            name: string;
            districtName: string;
            regionName: string;
          }[]
        >(
          `SELECT s.id, s.name, d.name AS districtName, r.name AS regionName
             FROM schools s JOIN districts d ON d.id = s.districtId
             JOIN regions r ON r.id = d.regionId
            WHERE s.id IN (${schoolIds.map(() => '?').join(',')})`,
          schoolIds,
        ),
      ]);
    const schoolById = new Map(schools.map((s) => [Number(s.id), s]));

    const personByPnfl = new Map(persons.map((p) => [p.pnfl, p]));
    const arrivalKeys = new Set(
      arrivals.map((a) => `${Number(a.schoolId)}:${a.date}`),
    );
    const rowByKey = new Map(
      rows.map((r) => [`${r.pnfl}:${Number(r.schoolId)}:${r.date}`, r]),
    );
    const isActiveOn = (m: SchoolMembership, date: string) =>
      m.startDate <= date && (m.endDate === null || m.endDate > date);
    const membershipOn = (pnfl: string, schoolId: number, date: string) =>
      memberships.find(
        (m) =>
          m.person.pnfl === pnfl &&
          m.schoolId === schoolId &&
          isActiveOn(m, date),
      );

    const stats = new Map<
      string,
      {
        present: number;
        absent: number;
        excused: number;
        workDays: number;
        lateDays: number;
        lateMinutes: number;
        cells: Map<string, PeriodCell>;
      }
    >();
    const statOf = (pnfl: string, schoolId: number) => {
      const key = `${pnfl}:${schoolId}`;
      let value = stats.get(key);
      if (!value) {
        value = {
          present: 0,
          absent: 0,
          excused: 0,
          workDays: 0,
          lateDays: 0,
          lateMinutes: 0,
          cells: new Map(),
        };
        stats.set(key, value);
      }
      return value;
    };

    for (const date of dates) {
      const dayMembers = pairs
        .map((pair) => ({
          pnfl: pair.pnfl,
          schoolId: Number(pair.schoolId),
          membership: membershipOn(pair.pnfl, Number(pair.schoolId), date),
        }))
        .filter((m) => m.membership);
      if (dayMembers.length === 0) continue;

      const [states, classStarts, lessonStarts] = await Promise.all([
        this.calendarResolver.resolveForAttendanceDay(
          date,
          membershipType,
          dayMembers.map((m) => ({
            schoolId: m.schoolId,
            classId: isStudent ? (m.membership!.classId ?? null) : null,
            primaryOnly: !isStudent && m.membership!.primaryOnly === true,
          })),
        ),
        isStudent
          ? loadClassStarts(
              this.dataSource,
              [
                ...new Set(
                  dayMembers
                    .map((m) => m.membership!.classId)
                    .filter((id): id is number => id != null),
                ),
              ],
              date,
            )
          : new Map<number, string>(),
        isStudent
          ? new Map<number, string>()
          : loadTeacherFirstLessons(
              this.dataSource,
              dayMembers.map((m) => m.membership!.id),
              date,
            ),
      ]);

      for (const member of dayMembers) {
        const membership = member.membership!;
        const row = rowByKey.get(`${member.pnfl}:${member.schoolId}:${date}`);
        const stat = statOf(member.pnfl, member.schoolId);
        const { state } = assumeWorkDay(
          states.get(
            attendanceCalendarKey(
              member.schoolId,
              isStudent ? (membership.classId ?? null) : null,
              !isStudent && membership.primaryOnly === true,
            ),
          ) ?? 'UNCONFIGURED',
          date,
          arrivalKeys.has(`${member.schoolId}:${date}`),
        );

        const present = Boolean(row && (row.firstInTime || row.lastOutTime));
        let cell: PeriodCell | null = null;
        if (present) {
          stat.present++;
          cell = { kind: 'present', at: row?.firstInTime ?? null, late: 0 };
          const start = isStudent
            ? membership.classId != null
              ? (classStarts.get(membership.classId) ?? null)
              : null
            : (lessonStarts.get(membership.id) ?? null);
          const late = minutesAfterStart(row?.firstInTime ?? null, start);
          if (late !== null && late > (thresholds.get(member.schoolId) ?? 5)) {
            stat.lateDays++;
            stat.lateMinutes += late;
            cell = { kind: 'late', at: row?.firstInTime ?? null, late };
          }
        }
        if (cell) stat.cells.set(date, cell);
        if (state !== 'WORK_DAY') {
          if (!cell) stat.cells.set(date, { kind: 'off', at: null, late: 0 });
          continue;
        }
        stat.workDays++;
        if (present || !row) continue;
        const personId = membership.personId;
        const excused = excuses.some(
          (e) =>
            Number(e.personId) === personId &&
            Number(e.schoolId) === member.schoolId &&
            e.startDate <= date &&
            e.endDate >= date,
        );
        if (excused) stat.excused++;
        else stat.absent++;
        stat.cells.set(date, {
          kind: excused ? 'excused' : 'absent',
          at: null,
          late: 0,
        });
      }
    }

    return pairs.map((pair) => {
      const schoolId = Number(pair.schoolId);
      const person = personByPnfl.get(pair.pnfl);
      const last =
        membershipOn(pair.pnfl, schoolId, to) ??
        memberships.find(
          (m) => m.person.pnfl === pair.pnfl && m.schoolId === schoolId,
        );
      const stat = statOf(pair.pnfl, schoolId);
      return {
        pnfl: pair.pnfl,
        person: person
          ? {
              id: person.id,
              firstName: person.firstName,
              lastName: person.lastName,
              middleName: person.middleName,
            }
          : null,
        schoolId,
        school: {
          id: schoolId,
          name: schoolById.get(schoolId)?.name ?? '',
          districtName: schoolById.get(schoolId)?.districtName ?? '',
          regionName: schoolById.get(schoolId)?.regionName ?? '',
        },
        className: isStudent ? (last?.schoolClass?.name ?? null) : null,
        workDays: stat.workDays,
        presentDays: stat.present,
        absentDays: stat.absent,
        excusedDays: stat.excused,
        lateDays: stat.lateDays,
        lateMinutes: stat.lateMinutes,
        cells: stat.cells,
      };
    });
  }

  /** So‘rovni tekshiradi va shaxslar sonini hisoblaydi (fayl yozilmaydi). */
  async prepare(
    query: GetAttendancePeriodQueryDto,
    user: AuthenticatedUser,
    membershipType: MembershipType,
  ) {
    const { from, to, dates } = this.validate(query);
    const base = await this.readService.filteredQuery(
      { ...query, attendanceStatus: undefined },
      user,
      membershipType,
      to,
    );
    const total = Number(
      (
        await base
          .clone()
          .select('COUNT(DISTINCT daily.pnfl, daily.schoolId)', 'total')
          .getRawOne<{ total: string }>()
      )?.total ?? 0,
    );
    if (total > MAX_EXPORT_PEOPLE)
      throw new BadRequestException(
        `Shaxslar juda ko‘p (${total}). Viloyat/tuman/maktab bo‘yicha filtrlang.`,
      );

    return { from, to, dates, base, total, estimatedRows: total };
  }

  /**
   * Davr jamlamasini Excelga yuklaydi: har bir shaxs — bir qator, har bir sana —
   * alohida ustun (kelish vaqti / kechikish / kelmagan / sababli), oxirida yig‘indilar.
   */
  async exportExcel(
    query: GetAttendancePeriodQueryDto,
    user: AuthenticatedUser,
    response: Response,
    membershipType: MembershipType,
    filenamePrefix: string,
  ): Promise<void> {
    const prepared = await this.prepare(query, user, membershipType);
    const { from, to } = prepared;
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filenamePrefix}-jamlama-${from}_${to}.xlsx"`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      await this.write(response, prepared, membershipType);
    } catch (error: unknown) {
      if (response.headersSent) {
        response.destroy(error instanceof Error ? error : undefined);
        return;
      }
      throw error;
    }
  }

  /** Faylga (yoki javobga) jamlama Excel yozadi. */
  async write(
    stream: Writable,
    prepared: Awaited<ReturnType<DailyAttendancePeriodService['prepare']>>,
    membershipType: MembershipType,
    options: ExportRunOptions = {},
  ): Promise<void> {
    const { dates, base, total } = prepared;
    const isStudent = membershipType === MembershipType.STUDENT;
    {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        stream,
        useStyles: true,
        useSharedStrings: false,
      });
      const sheet = workbook.addWorksheet('Jamlama', {
        views: [{ state: 'frozen', xSplit: isStudent ? 6 : 5, ySplit: 1 }],
      });
      const dateHeader = (date: string) =>
        `${date.slice(8, 10)}.${date.slice(5, 7)}`;
      sheet.columns = [
        { header: '№', key: 'number', width: 8 },
        { header: 'Viloyat', key: 'region', width: 20 },
        { header: 'Tuman', key: 'district', width: 20 },
        { header: 'Maktab', key: 'school', width: 24 },
        ...(isStudent ? [{ header: 'Sinf', key: 'className', width: 10 }] : []),
        { header: 'F.I.Sh.', key: 'fullName', width: 36 },
        ...dates.map((date) => ({
          header: dateHeader(date),
          key: `d${date}`,
          width: 11,
        })),
        { header: 'O‘quv kunlari', key: 'workDays', width: 11 },
        { header: 'Kelgan', key: 'present', width: 9 },
        { header: 'Kelmagan', key: 'absent', width: 10 },
        { header: 'Sababli', key: 'excused', width: 9 },
        { header: 'Kechikkan kun', key: 'lateDays', width: 11 },
        { header: 'Jami kechikish (daq)', key: 'lateMinutes', width: 14 },
      ];
      const header = sheet.getRow(1);
      header.font = { bold: true };
      header.alignment = {
        horizontal: 'center',
        vertical: 'middle',
        wrapText: true,
      };
      header.commit();

      const fills: Record<string, string> = {
        late: 'FFFDE68A',
        absent: 'FFFECACA',
        excused: 'FFBFDBFE',
        off: 'FFE5E7EB',
      };
      const time = (value: Date | null) =>
        value
          ? new Intl.DateTimeFormat('en-GB', {
              timeZone: 'Asia/Tashkent',
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23',
            }).format(value)
          : '';
      const text = (value: string) =>
        /^\s*[=+\-@]/.test(value) ? `'${value}` : value;

      let number = 0;
      for (let offset = 0; offset < total; offset += EXPORT_BATCH) {
        if (stream.destroyed || (await options.isCancelled?.())) return;
        const pairs = await base
          .clone()
          .select('daily.pnfl', 'pnfl')
          .addSelect('daily.schoolId', 'schoolId')
          .groupBy('daily.schoolId')
          .addGroupBy('daily.pnfl')
          .orderBy('daily.schoolId', 'ASC')
          .addOrderBy('daily.pnfl', 'ASC')
          .offset(offset)
          .limit(EXPORT_BATCH)
          .getRawMany<{ pnfl: string; schoolId: number | string }>();
        if (pairs.length === 0) break;

        for (const row of await this.computeRows(
          pairs,
          dates,
          membershipType,
        )) {
          const person = row.person;
          const values: Record<string, string | number> = {
            number: ++number,
            region: text(row.school.regionName),
            district: text(row.school.districtName),
            school: text(row.school.name),
            className: text(row.className ?? ''),
            fullName: text(
              person
                ? [person.lastName, person.firstName, person.middleName]
                    .filter(Boolean)
                    .join(' ')
                : '',
            ),
            workDays: row.workDays,
            present: row.presentDays,
            absent: row.absentDays,
            excused: row.excusedDays,
            lateDays: row.lateDays,
            lateMinutes: row.lateMinutes,
          };
          for (const date of dates) {
            const cell = row.cells.get(date);
            values[`d${date}`] = !cell
              ? ''
              : cell.kind === 'present'
                ? time(cell.at)
                : cell.kind === 'late'
                  ? `${time(cell.at)} (+${cell.late})`
                  : cell.kind === 'absent'
                    ? 'Kelmagan'
                    : cell.kind === 'excused'
                      ? 'Sababli'
                      : 'Dam';
          }
          const excelRow = sheet.addRow(values);
          dates.forEach((date, index) => {
            const kind = row.cells.get(date)?.kind;
            const argb = kind ? fills[kind] : undefined;
            if (!argb) return;
            const excelCell = excelRow.getCell((isStudent ? 7 : 6) + index);
            excelCell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb },
            };
          });
          excelRow.commit();
        }
        options.onProgress?.(number, total);
      }
      sheet.commit();
      await workbook.commit();
    }
  }
}
