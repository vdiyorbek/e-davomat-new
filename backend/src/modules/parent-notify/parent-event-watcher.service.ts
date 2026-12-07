import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { RedisService } from '../../redis/redis.service';
import { SettingsService } from '../system-settings/settings.service';
import { ParentNotifyService, tashkentParts } from './parent-notify.service';
import { str } from './str';

type Row = Record<string, unknown>;

const CURSOR_KEY = 'edavomat:parent:event-cursor';
const BATCH = 2000;
const FRESH_MS = 3 * 3600_000; // eski (qayta olingan) eventlar uchun xabar yuborilmaydi

const toMinutes = (time: string): number => {
  const [h = '0', m = '0'] = time.split(':');
  return Number(h) * 60 + Number(m);
};

/**
 * Yangi eventlarni kuzatadi: o‘quvchining kunlik birinchi KIRISHI («keldi») va
 * CHIQISHI («ketdi») ota-onaga xabar bo‘ladi. Sinfning smenasi (1- yoki 2-smena) bo‘lsa:
 * smena boshlanishidan keyin kechikkan bo‘lsa «kechikdi», smena tugashidan oldin
 * chiqqan bo‘lsa «erta chiqdi» deb alohida yoziladi. Faqat ulangan maktablar.
 * Kursor Redis'da; birinchi ishga tushishda mavjud eventlar xabar qilinmaydi.
 */
@Injectable()
export class ParentEventWatcher {
  private readonly logger = new Logger(ParentEventWatcher.name);
  private running = false;
  private seen = new Set<string>();
  private seenDay = '';

  constructor(
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly parents: ParentNotifyService,
    private readonly settings: SettingsService,
  ) {}

  @Cron('*/20 * * * * *', { timeZone: 'Asia/Tashkent' })
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const client = this.redis.getClient();
      const saved = await client.get(CURSOR_KEY);
      if (saved === null) {
        const [row]: Row[] = await this.dataSource.query(
          'SELECT COALESCE(MAX(id), 0) AS id FROM attendance_events',
        );
        await client.set(CURSOR_KEY, str(row?.id ?? 0));
        return;
      }
      const events: Row[] = await this.dataSource.query(
        `SELECT id, schoolId, pnfl, direction, eventAt FROM attendance_events
          WHERE id > ? ORDER BY id ASC LIMIT ${BATCH}`,
        [saved],
      );
      if (events.length === 0) return;

      await this.process(events);
      await client.set(CURSOR_KEY, str(events[events.length - 1]?.id));
    } catch (error) {
      this.logger.error(`Event kuzatuvi: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async process(events: Row[]): Promise<void> {
    const enabled = await this.parents.enabledSchoolIds();
    if (enabled.size === 0) return;
    const now = Date.now();
    const today = tashkentParts(new Date()).date;
    if (this.seenDay !== today) {
      this.seen = new Set();
      this.seenDay = today;
    }

    const fresh = events.filter(
      (event) =>
        enabled.has(Number(event.schoolId)) &&
        now - new Date(event.eventAt as Date).getTime() < FRESH_MS,
    );
    if (fresh.length === 0) return;

    // pnfl → faol o‘quvchi (shu maktabda)
    const pnfls = [...new Set(fresh.map((event) => str(event.pnfl)))];
    const students: Row[] = await this.dataSource.query(
      `SELECT p.id, p.pnfl, p.firstName, p.lastName, m.schoolId, m.classId
         FROM persons p JOIN school_memberships m ON m.personId = p.id AND m.type = 'STUDENT'
              AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
         JOIN schools sc ON sc.id = m.schoolId
        WHERE p.deletedAt IS NULL AND p.pnfl IN (${pnfls.map(() => '?').join(',')})`,
      pnfls,
    );
    const byKey = new Map(
      students.map((row) => [`${Number(row.schoolId)}:${str(row.pnfl)}`, row]),
    );

    // Sinflarning bugungi smenasi: «ketdi» smena tugagach (oxirgi chiqish bilan) yuboriladi.
    const classIds = [
      ...new Set(
        students
          .map((row) => Number(row.classId))
          .filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    const shiftEndByClass = new Map<number, string>();
    if (classIds.length > 0) {
      const shifts: Row[] = await this.dataSource.query(
        `SELECT cs.classId, TIME_FORMAT(st.endTime, '%H:%i') AS endTime
           FROM school_class_shifts cs JOIN school_shifts st ON st.id = cs.shiftId
          WHERE cs.classId IN (${classIds.map(() => '?').join(',')})
            AND cs.startDate <= ? AND (cs.endDate IS NULL OR cs.endDate >= ?)`,
        [...classIds, today, today],
      );
      for (const row of shifts)
        shiftEndByClass.set(Number(row.classId), str(row.endTime));
    }
    const holdMs = this.settings.getInt('parentLeaveHoldMinutes') * 60_000;
    const earlyMin = this.settings.getInt('parentEarlyLeaveMinutes');

    // Terminaldan hodisalar kech/tartibsiz kelishi mumkin: kirish har doim chiqishdan oldin ko‘riladi.
    fresh.sort(
      (a, b) =>
        new Date(a.eventAt as Date).getTime() -
        new Date(b.eventAt as Date).getTime(),
    );
    for (const event of fresh) {
      const student = byKey.get(`${Number(event.schoolId)}:${str(event.pnfl)}`);
      if (!student) continue;
      const at = new Date(event.eventAt as Date);
      const t = tashkentParts(at);
      const personId = Number(student.id);
      const isIn = event.direction === 'IN';
      // Smena tugashiga yaqin yoki undan keyingi chiqish — «oxirgi» (smena tugagach yuboriladi);
      // smena tugashidan sezilarli oldin chiqish — «erta» (tezroq yuboriladi, matni oddiy «ketdi»).
      const shiftEnd = shiftEndByClass.get(Number(student.classId));
      const finalLeave =
        !shiftEnd || toMinutes(t.time) >= toMinutes(shiftEnd) - earlyMin;
      // Kirish — kunda bir marta (birinchisi). Chiqish — har hodisa uchun (kutish vaqtidan keyin tekshiriladi).
      const key = isIn ? `arr:${personId}:${t.date}` : `lft:${str(event.id)}`;
      if (this.seen.has(key)) continue;

      if (!isIn) {
        // «Ketdi» faqat shu kuni kirgan bo‘lsa.
        const [entered]: Row[] = await this.dataSource.query(
          `SELECT 1 AS ok FROM attendance_events
            WHERE schoolId = ? AND pnfl = ? AND direction = 'IN' AND eventAt >= ? AND eventAt <= ? LIMIT 1`,
          [
            Number(event.schoolId),
            str(event.pnfl),
            new Date(`${t.date}T00:00:00+05:00`),
            at,
          ],
        );
        if (!entered) continue;
      }
      this.seen.add(key);
      const payload = {
        name: `${str(student.lastName ?? '')} ${str(student.firstName ?? '')}`.trim(),
        time: t.time,
        // Xabar bilan turniket olgan shu hodisaning rasmi yuboriladi.
        eventId: str(event.id),
        ...(isIn
          ? {}
          : {
              exitAt: at.toISOString(),
              final: finalLeave ? 1 : 0,
              pnfl: str(event.pnfl),
              schoolId: Number(event.schoolId),
            }),
      };
      if (isIn) {
        await this.parents.enqueue(personId, 'ARRIVED', key, payload);
        continue;
      }
      // Chiqish: o‘quvchi uchun kunda BITTA xabar — oxirgi chiqish vaqti bilan.
      // Oxirgi chiqish: smena tugashidan keyin (kutish vaqti bilan), erta chiqish: chiqqanidan kutish vaqti o‘tgach.
      const afterExit = at.getTime() + holdMs;
      const afterShift = shiftEnd
        ? new Date(`${t.date}T${shiftEnd}:00+05:00`).getTime() + holdMs
        : 0;
      const notBefore = new Date(
        finalLeave ? Math.max(afterExit, afterShift) : afterExit,
      );
      const dayKey = `${finalLeave ? 'lft' : 'lftE'}:${personId}:${t.date}`;
      if (
        await this.parents.refreshPendingLeft(
          personId,
          dayKey,
          payload,
          notBefore,
        )
      ) {
        continue; // yuborilmagan xabar yangi (oxirgi) chiqish bilan yangilandi
      }
      const last = await this.parents.lastLeftOfDay(personId, dayKey);
      if (last) {
        // Kunda BITTA «ketdi»: bittasi yuborilgan bo‘lsa, keyingi chiqishlar ota-onaga yuborilmaydi.
        if (last.sent) continue;
        // Oldingi «ketdi» allaqachon yuborilgan/o‘tkazilgan. Yangi xabar faqat o‘quvchi qaytib kirib,
        // yana chiqqan bo‘lsa (yangi «epizod»); takroriy skan uchun xabar yuborilmaydi.
        const [reentered]: Row[] = last.exitAt
          ? await this.dataSource.query(
              `SELECT 1 AS ok FROM attendance_events
                WHERE schoolId = ? AND pnfl = ? AND direction = 'IN' AND eventAt > ? AND eventAt < ? LIMIT 1`,
              [Number(event.schoolId), str(event.pnfl), last.exitAt, at],
            )
          : [];
        if (
          !reentered ||
          (last.exitAt && at.getTime() <= last.exitAt.getTime())
        )
          continue;
        await this.parents.enqueue(
          personId,
          'LEFT',
          `${dayKey}:${str(event.id)}`,
          payload,
          notBefore,
        );
        continue;
      }
      await this.parents.enqueue(personId, 'LEFT', dayKey, payload, notBefore);
    }
  }
}
