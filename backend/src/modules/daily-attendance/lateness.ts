import type { DataSource } from 'typeorm';

import { tashkentMinutes, timeToMinutes } from '../dashboard/stats-rules';

/** «HH:MM:SS» → «HH:MM». */
export function shortTime(value: string | null): string | null {
  return value ? value.slice(0, 5) : null;
}

/**
 * Kelish vaqtining dars (smena) boshlanishidan necha daqiqa keyin ekani.
 * Erta kelgan bo‘lsa 0. Boshlanish yoki kelish vaqti noma’lum bo‘lsa null.
 */
export function minutesAfterStart(
  firstIn: Date | string | null,
  expectedStart: string | null,
): number | null {
  if (!firstIn || !expectedStart) return null;
  const at = new Date(firstIn);
  if (Number.isNaN(at.getTime())) return null;
  return Math.max(0, tashkentMinutes(at) - timeToMinutes(expectedStart));
}

/** Sinflarning berilgan sanadagi smena boshlanish vaqti (classId → «HH:MM:SS»). */
export async function loadClassStarts(
  dataSource: DataSource,
  classIds: number[],
  date: string,
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  if (classIds.length === 0) return result;
  const rows: { classId: number; startTime: string }[] = await dataSource.query(
    `SELECT cs.classId, ss.startTime
         FROM school_class_shifts cs JOIN school_shifts ss ON ss.id = cs.shiftId
        WHERE cs.classId IN (${classIds.map(() => '?').join(',')})
          AND cs.startDate <= ? AND (cs.endDate IS NULL OR cs.endDate > ?)`,
    [...classIds, date, date],
  );
  for (const row of rows)
    result.set(Number(row.classId), String(row.startTime));
  return result;
}

/** O‘qituvchilarning berilgan sanadagi birinchi darsi (membershipId → «HH:MM:SS»). */
export async function loadTeacherFirstLessons(
  dataSource: DataSource,
  membershipIds: number[],
  date: string,
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (membershipIds.length === 0 || dayOfWeek === 0) return result;
  const rows: { membershipId: number; startTime: string }[] =
    await dataSource.query(
      `SELECT a.teacherMembershipId AS membershipId, MIN(ls.startTime) AS startTime
         FROM lesson_schedules ls
         JOIN teacher_class_subjects a ON a.id = ls.teacherAssignmentId
        WHERE a.teacherMembershipId IN (${membershipIds.map(() => '?').join(',')})
          AND ls.dayOfWeek = ? AND ls.isActive = 1
          AND ls.startDate <= ? AND (ls.endDate IS NULL OR ls.endDate > ?)
        GROUP BY a.teacherMembershipId`,
      [...membershipIds, dayOfWeek, date, date],
    );
  for (const row of rows)
    result.set(Number(row.membershipId), String(row.startTime));
  return result;
}

/** Maktablarning kechikish chegarasi (daqiqa). Standart — 5. */
export async function loadLateThresholds(
  dataSource: DataSource,
  schoolIds: number[],
): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  if (schoolIds.length === 0) return result;
  const rows: { id: number; lateThresholdMinutes: number }[] =
    await dataSource.query(
      `SELECT id, lateThresholdMinutes FROM schools WHERE id IN (${schoolIds.map(() => '?').join(',')})`,
      schoolIds,
    );
  for (const row of rows)
    result.set(Number(row.id), Number(row.lateThresholdMinutes));
  return result;
}
