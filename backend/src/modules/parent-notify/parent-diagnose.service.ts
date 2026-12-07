import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { RedisService } from '../../redis/redis.service';
import { ParentEntryHealthService } from './parent-entry-health.service';
import { tashkentDayStart } from './tashkent-time';
import { tashkentParts } from './parent-notify.service';
import { TelegramApiService, telegramConfig } from './telegram-api.service';
import { str } from './str';

type Row = Record<string, unknown>;

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'info';

export interface DiagnoseCheck {
  key: string;
  status: CheckStatus;
  /** Interfeysda matnga qo‘yiladigan qiymatlar (sonlar, nomlar). */
  values?: Record<string, string | number | null>;
}

const CURSOR_KEY = 'edavomat:parent:event-cursor';
const ACTIVE_STUDENT = `m.type = 'STUDENT'
  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))
  AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))`;

function maskPhone(phoneKey: string | null): string {
  return phoneKey
    ? `+998 ** *** ${phoneKey.slice(-4, -2)} ${phoneKey.slice(-2)}`
    : '—';
}

/**
 * Ota-onalarga xabar yuborish zanjirini bosqichma-bosqich tekshiradi: bot → maktab → ota-ona →
 * terminal → xabar. Har bir bosqich «yaxshi / diqqat / muammo» holatida qaytadi.
 */
@Injectable()
export class ParentDiagnoseService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly redis: RedisService,
    private readonly entry: ParentEntryHealthService,
  ) {}

  /** Umumiy (maktabga bog‘liq bo‘lmagan) tekshiruvlar: bot, manzil, webhook, voqealar oqimi. */
  private async general(): Promise<DiagnoseCheck[]> {
    const config = telegramConfig();
    const checks: DiagnoseCheck[] = [];

    checks.push({
      key: 'botToken',
      status: this.telegram.configured ? 'ok' : 'fail',
    });
    checks.push({
      key: 'publicUrl',
      status: config.publicUrl.startsWith('https://') ? 'ok' : 'fail',
      values: { url: config.publicUrl || null },
    });

    if (this.telegram.configured) {
      try {
        const me = await this.telegram.call<{ username?: string }>('getMe');
        const info = await this.telegram.call<{
          url?: string;
          pending_update_count?: number;
          last_error_message?: string;
        }>('getWebhookInfo');
        const expected = `${config.publicUrl}/api/telegram/webhook`;
        const pending = info.pending_update_count ?? 0;
        let status: CheckStatus = 'ok';
        if (!info.url || info.url !== expected) status = 'fail';
        else if (info.last_error_message) status = 'warn';
        else if (pending > 50) status = 'warn';
        checks.push({
          key: 'webhook',
          status,
          values: {
            bot: me.username ?? null,
            url: info.url ?? null,
            expected,
            pending,
            error: info.last_error_message ?? null,
          },
        });
      } catch {
        checks.push({
          key: 'webhook',
          status: 'fail',
          values: { error: 'connect' },
        });
      }
    }

    // Terminal voqealarini ota-onalarga yetkazuvchi kuzatuvchi orqada qolmaganmi.
    try {
      const saved = await this.redis.getClient().get(CURSOR_KEY);
      const [row] = await this.dataSource.query<Row[]>(
        'SELECT COALESCE(MAX(id), 0) AS id FROM attendance_events',
      );
      const max = Number(row?.id ?? 0);
      if (saved === null) {
        checks.push({ key: 'watcher', status: 'warn', values: { lag: null } });
      } else {
        const lag = Math.max(0, max - Number(saved));
        checks.push({
          key: 'watcher',
          status: lag > 20000 ? 'fail' : lag > 2000 ? 'warn' : 'ok',
          values: { lag },
        });
      }
    } catch {
      checks.push({ key: 'watcher', status: 'warn', values: { lag: null } });
    }
    return checks;
  }

  /** Maktab bo‘yicha zanjir. */
  async school(schoolId: number) {
    const [school] = await this.dataSource.query<Row[]>(
      `SELECT s.id, s.name, d.name AS district FROM schools s JOIN districts d ON d.id = s.districtId WHERE s.id = ?`,
      [schoolId],
    );
    if (!school) throw new NotFoundException('Maktab topilmadi');

    const checks = await this.general();

    const [settings] = await this.dataSource.query<Row[]>(
      `SELECT enabled, TIME_FORMAT(defaultAbsentTime, '%H:%i') AS absentTime, graceMinutes
         FROM parent_notification_schools WHERE schoolId = ?`,
      [schoolId],
    );
    const enabled = Number(settings?.enabled ?? 0) === 1;
    checks.push({
      key: 'schoolEnabled',
      status: enabled ? 'ok' : 'fail',
      values: settings
        ? {
            absentTime: str(settings.absentTime),
            grace: Number(settings.graceMinutes),
          }
        : undefined,
    });

    const [counts] = await this.dataSource.query<Row[]>(
      `SELECT COUNT(DISTINCT m.personId) AS students,
              COUNT(DISTINCT CASE WHEN g.phoneKey IS NOT NULL THEN m.personId END) AS withPhone,
              COUNT(DISTINCT CASE WHEN l.id IS NOT NULL AND l.blockedAt IS NULL THEN m.personId END) AS reachable,
              COUNT(DISTINCT CASE WHEN l.id IS NOT NULL AND l.blockedAt IS NOT NULL THEN m.personId END) AS blocked
         FROM school_memberships m
         LEFT JOIN person_guardians g ON g.personId = m.personId AND g.phoneKey IS NOT NULL
         LEFT JOIN parent_telegram_links l ON l.phoneKey = g.phoneKey
        WHERE m.schoolId = ? AND ${ACTIVE_STUDENT}`,
      [schoolId],
    );
    const students = Number(counts?.students ?? 0);
    const withPhone = Number(counts?.withPhone ?? 0);
    const reachable = Number(counts?.reachable ?? 0);
    const blocked = Number(counts?.blocked ?? 0);
    checks.push({
      key: 'students',
      status: students > 0 ? 'ok' : 'fail',
      values: { students },
    });
    checks.push({
      key: 'guardianPhones',
      status:
        students === 0
          ? 'info'
          : withPhone === 0
            ? 'fail'
            : withPhone < students * 0.5
              ? 'warn'
              : 'ok',
      values: {
        withPhone,
        students,
        missing: Math.max(0, students - withPhone),
      },
    });
    checks.push({
      key: 'parentsLinked',
      status:
        students === 0
          ? 'info'
          : reachable === 0
            ? 'fail'
            : reachable < students * 0.2
              ? 'warn'
              : 'ok',
      values: { reachable, students, withPhone },
    });
    if (blocked > 0)
      checks.push({
        key: 'parentsBlocked',
        status: 'warn',
        values: { blocked },
      });

    const health = await this.entry.assess(schoolId);
    checks.push({
      key: 'entryTerminals',
      status: health.ok ? 'ok' : 'fail',
      values: {
        reason: health.reason,
        terminals: health.terminals,
        unreliable: health.unreliable,
      },
    });

    const dayStart = tashkentDayStart(tashkentParts(new Date()).date);
    const [events] = await this.dataSource.query<Row[]>(
      `SELECT COUNT(*) AS total, MAX(eventAt) AS last
         FROM attendance_events WHERE schoolId = ? AND direction = 'IN' AND eventAt >= ?`,
      [schoolId, dayStart],
    );
    checks.push({
      key: 'eventsToday',
      status: Number(events?.total ?? 0) > 0 ? 'ok' : 'warn',
      values: {
        count: Number(events?.total ?? 0),
        last: events?.last ? new Date(events.last as Date).toISOString() : null,
      },
    });

    const [shifts] = await this.dataSource.query<Row[]>(
      `SELECT COUNT(*) AS total,
              SUM(EXISTS (SELECT 1 FROM school_class_shifts cs WHERE cs.classId = c.id
                          AND cs.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))
                          AND (cs.endDate IS NULL OR cs.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))))) AS withShift
         FROM school_classes c WHERE c.schoolId = ?
          AND c.academicYear = (SELECT MAX(academicYear) FROM school_classes WHERE schoolId = ?)`,
      [schoolId, schoolId],
    );
    const total = Number(shifts?.total ?? 0);
    const withShift = Number(shifts?.withShift ?? 0);
    checks.push({
      key: 'classShifts',
      status:
        total === 0
          ? 'info'
          : withShift === total
            ? 'ok'
            : withShift === 0
              ? 'fail'
              : 'warn',
      values: { withShift, total, missing: total - withShift },
    });

    const statuses = await this.dataSource.query<Row[]>(
      `SELECT pm.status, COUNT(*) AS total
         FROM parent_messages pm
         JOIN school_memberships m ON m.personId = pm.personId AND m.schoolId = ? AND ${ACTIVE_STUDENT}
        WHERE pm.createdAt >= ? GROUP BY pm.status`,
      [schoolId, dayStart],
    );
    const by = Object.fromEntries(
      statuses.map((row) => [str(row.status), Number(row.total)]),
    );
    const sent = by.SENT ?? 0;
    const failed = by.FAILED ?? 0;
    const pending = by.PENDING ?? 0;
    const errors = await this.dataSource.query<Row[]>(
      `SELECT pm.error, COUNT(*) AS total
         FROM parent_messages pm
         JOIN school_memberships m ON m.personId = pm.personId AND m.schoolId = ? AND ${ACTIVE_STUDENT}
        WHERE pm.createdAt >= ? AND pm.status = 'FAILED' AND pm.error IS NOT NULL
        GROUP BY pm.error ORDER BY total DESC LIMIT 3`,
      [schoolId, dayStart],
    );
    checks.push({
      key: 'messagesToday',
      status:
        failed > 0 && failed >= sent ? 'fail' : failed > 0 ? 'warn' : 'ok',
      values: {
        sent,
        pending,
        failed,
        topError: errors[0] ? str(errors[0].error) : null,
      },
    });

    return {
      school: {
        id: Number(school.id),
        name: str(school.name),
        district: str(school.district),
      },
      checks,
      summary: {
        ok: checks.filter((c) => c.status === 'ok').length,
        warn: checks.filter((c) => c.status === 'warn').length,
        fail: checks.filter((c) => c.status === 'fail').length,
      },
    };
  }

  /** Bitta o‘quvchi bo‘yicha: nima uchun ota-onasiga xabar kelmadi? */
  async student(query: string) {
    const value = query.trim();
    const digits = value.replace(/\D/g, '');
    if (!digits) throw new BadRequestException('PINFL (14 raqam) kiriting');
    const [person] = await this.dataSource.query<Row[]>(
      `SELECT id, pnfl, firstName, lastName FROM persons WHERE pnfl = ? AND deletedAt IS NULL`,
      [digits],
    );
    if (!person)
      throw new NotFoundException('Bunday PINFL bilan shaxs topilmadi');
    const personId = Number(person.id);

    const [membership] = await this.dataSource.query<Row[]>(
      `SELECT m.schoolId, s.name AS schoolName, c.name AS className, m.classId
         FROM school_memberships m JOIN schools s ON s.id = m.schoolId
         LEFT JOIN school_classes c ON c.id = m.classId
        WHERE m.personId = ? AND ${ACTIVE_STUDENT} ORDER BY m.startDate DESC LIMIT 1`,
      [personId],
    );

    const checks: DiagnoseCheck[] = [];
    checks.push({
      key: 'studentActive',
      status: membership ? 'ok' : 'fail',
      values: membership
        ? {
            school: str(membership.schoolName),
            className: membership.className ? str(membership.className) : null,
          }
        : undefined,
    });

    let schoolEnabled = false;
    if (membership) {
      const [ps] = await this.dataSource.query<Row[]>(
        'SELECT enabled FROM parent_notification_schools WHERE schoolId = ?',
        [Number(membership.schoolId)],
      );
      schoolEnabled = Number(ps?.enabled ?? 0) === 1;
      checks.push({
        key: 'schoolEnabled',
        status: schoolEnabled ? 'ok' : 'fail',
      });
    }

    const guardians = await this.dataSource.query<Row[]>(
      `SELECT g.relation, g.phoneKey, l.id AS linkId, l.blockedAt, l.notifyArrival, l.notifyLeave, l.notifyAbsent, l.notifyExcuse
         FROM person_guardians g LEFT JOIN parent_telegram_links l ON l.phoneKey = g.phoneKey
        WHERE g.personId = ?`,
      [personId],
    );
    const withPhone = guardians.filter((g) => g.phoneKey);
    checks.push({
      key: 'studentPhones',
      status: withPhone.length > 0 ? 'ok' : 'fail',
      values: { count: withPhone.length },
    });
    const parents = withPhone.map((g) => ({
      relation: str(g.relation),
      phone: maskPhone(str(g.phoneKey)),
      linked: g.linkId !== null,
      blocked: g.blockedAt !== null && g.blockedAt !== undefined,
      prefs: {
        arrival: Number(g.notifyArrival ?? 0) === 1,
        leave: Number(g.notifyLeave ?? 0) === 1,
        absent: Number(g.notifyAbsent ?? 0) === 1,
        excuse: Number(g.notifyExcuse ?? 0) === 1,
      },
    }));
    const reachable = parents.filter((p) => p.linked && !p.blocked);
    checks.push({
      key: 'parentLinked',
      status:
        withPhone.length === 0 ? 'info' : reachable.length > 0 ? 'ok' : 'fail',
      values: {
        linked: parents.filter((p) => p.linked).length,
        blocked: parents.filter((p) => p.blocked).length,
        total: parents.length,
      },
    });

    const dayStart = tashkentDayStart(tashkentParts(new Date()).date);
    const events = membership
      ? await this.dataSource.query<Row[]>(
          `SELECT direction, eventAt FROM attendance_events
            WHERE schoolId = ? AND pnfl = ? AND eventAt >= ? ORDER BY eventAt DESC LIMIT 5`,
          [Number(membership.schoolId), digits, dayStart],
        )
      : [];
    checks.push({
      key: 'eventToday',
      status: events.length > 0 ? 'ok' : 'warn',
      values: { count: events.length },
    });

    const messages = await this.dataSource.query<Row[]>(
      `SELECT kind, status, attempts, error, createdAt, sentAt FROM parent_messages
        WHERE personId = ? ORDER BY id DESC LIMIT 10`,
      [personId],
    );

    return {
      student: {
        pnfl: str(person.pnfl),
        name: `${str(person.lastName ?? '')} ${str(person.firstName ?? '')}`.trim(),
        school: membership ? str(membership.schoolName) : null,
        className: membership?.className ? str(membership.className) : null,
      },
      checks,
      parents,
      events: events.map((e) => ({
        direction: str(e.direction),
        at: new Date(e.eventAt as Date).toISOString(),
      })),
      messages: messages.map((m) => ({
        kind: str(m.kind),
        status: str(m.status),
        attempts: Number(m.attempts),
        error: m.error ? str(m.error) : null,
        createdAt: new Date(m.createdAt as Date).toISOString(),
        sentAt: m.sentAt ? new Date(m.sentAt as Date).toISOString() : null,
      })),
      summary: {
        ok: checks.filter((c) => c.status === 'ok').length,
        warn: checks.filter((c) => c.status === 'warn').length,
        fail: checks.filter((c) => c.status === 'fail').length,
      },
    };
  }
}
