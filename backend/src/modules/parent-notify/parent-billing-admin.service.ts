import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ParentBillingService } from './parent-billing.service';
import { tashkentParts } from './parent-notify.service';
import { tashkentDayStart, tashkentMonthStart } from './tashkent-time';
import { str } from './str';

type Row = Record<string, unknown>;

export type ParentFilter =
  'ALL' | 'PAID' | 'FREE' | 'LIMIT' | 'EXPIRING' | 'EXPIRED';

const FILTERS: readonly ParentFilter[] = [
  'ALL',
  'PAID',
  'FREE',
  'LIMIT',
  'EXPIRING',
  'EXPIRED',
];

/** Pullik tariflar (qo‘lda berilgan bepul obuna — GRANT — tushumga kirmaydi). */
const PAYING = "('MONTH', 'YEAR')";

const ACTIVE = `EXISTS (SELECT 1 FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID' AND p.periodEnd > UTC_TIMESTAMP(3))`;

/** +998 90 *** ** 67: ota-ona telefoni to‘liq ko‘rsatilmaydi. */
function maskPhone(phoneKey: string): string {
  if (phoneKey.length < 9) return '—';
  return `+998 ${phoneKey.slice(0, 2)} *** ** ${phoneKey.slice(-2)}`;
}

/** Bosh administrator: obuna ko‘rsatkichlari, maktab kesimi va ota-onalar ro‘yxati. */
@Injectable()
export class ParentBillingAdminService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly billing: ParentBillingService,
  ) {}

  private num(row: Row | undefined, key: string): number {
    return Number(row?.[key] ?? 0);
  }

  /** Umumiy ko‘rsatkichlar, so‘nggi 30 kun va 6 oy tushumi. */
  async overview() {
    const config = await this.billing.config();
    const today = tashkentParts(new Date()).date;
    const month = today.slice(0, 7);
    const todayStart = tashkentDayStart(today);
    const monthStart = tashkentMonthStart(month);
    const prevMonthStart = tashkentMonthStart(month, -1);
    const [k]: Row[] = await this.dataSource.query(
      `SELECT
         (SELECT COUNT(*) FROM parent_telegram_links WHERE phoneKey IS NOT NULL AND blockedAt IS NULL) AS connected,
         (SELECT COUNT(*) FROM parent_telegram_links WHERE blockedAt IS NOT NULL) AS blocked,
         (SELECT COUNT(DISTINCT linkId) FROM parent_payments WHERE status = 'PAID' AND plan IN ${PAYING} AND periodEnd > UTC_TIMESTAMP(3)) AS paying,
         (SELECT COUNT(DISTINCT linkId) FROM parent_payments WHERE status = 'PAID' AND plan = 'GRANT' AND periodEnd > UTC_TIMESTAMP(3)) AS granted,
         (SELECT COUNT(*) FROM (SELECT linkId FROM parent_payments WHERE status = 'PAID' GROUP BY linkId
              HAVING MAX(periodEnd) > UTC_TIMESTAMP(3) AND MAX(periodEnd) <= DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY)) e) AS expiring,
         (SELECT COUNT(*) FROM parent_usage u WHERE u.month = ? AND u.used >= ?
              AND NOT EXISTS (SELECT 1 FROM parent_payments p WHERE p.linkId = u.linkId AND p.status = 'PAID' AND p.periodEnd > UTC_TIMESTAMP(3))) AS limitHit,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID' AND paidAt >= ?) AS revenueToday,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID' AND paidAt >= ?) AS revenueMonth,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID'
              AND paidAt >= ? AND paidAt < ?) AS revenuePrev,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID') AS revenueTotal,
         (SELECT COUNT(*) FROM parent_payments WHERE status = 'PAID' AND plan IN ${PAYING} AND paidAt >= ?) AS paymentsMonth,
         (SELECT COUNT(*) FROM parent_payments WHERE status = 'PAID' AND plan = 'MONTH' AND paidAt >= ?) AS monthPlans,
         (SELECT COUNT(*) FROM parent_payments WHERE status = 'PAID' AND plan = 'YEAR' AND paidAt >= ?) AS yearPlans,
         (SELECT COUNT(*) FROM parent_payments WHERE status = 'FAILED' AND createdAt >= ?) AS failedWeek`,
      [
        month,
        config.freeLimit,
        todayStart,
        monthStart,
        prevMonthStart,
        monthStart,
        monthStart,
        monthStart,
        monthStart,
        new Date(Date.now() - 7 * 86_400_000),
      ],
    );
    const messages: Row[] = await this.dataSource.query(
      `SELECT status, (error LIKE 'bepul limit%') AS byLimit, COUNT(*) AS n FROM parent_messages
        WHERE createdAt >= ? AND kind IN ('ARRIVED', 'LEFT', 'ABSENT')
        GROUP BY status, byLimit`,
      [monthStart],
    );
    const sent = messages
      .filter((row) => str(row.status) === 'SENT')
      .reduce((sum, row) => sum + this.num(row, 'n'), 0);
    const blockedByLimit = messages
      .filter((row) => Number(row.byLimit) === 1)
      .reduce((sum, row) => sum + this.num(row, 'n'), 0);

    const daily: Row[] = await this.dataSource.query(
      `SELECT DATE_FORMAT(DATE_ADD(paidAt, INTERVAL 5 HOUR), '%Y-%m-%d') AS day, SUM(amount) AS amount, COUNT(*) AS n FROM parent_payments
        WHERE status = 'PAID' AND plan IN ${PAYING} AND paidAt >= ?
        GROUP BY day`,
      [new Date(todayStart.getTime() - 29 * 86_400_000)],
    );
    const monthly: Row[] = await this.dataSource.query(
      `SELECT DATE_FORMAT(DATE_ADD(paidAt, INTERVAL 5 HOUR), '%Y-%m') AS month, SUM(amount) AS amount, COUNT(*) AS n FROM parent_payments
        WHERE status = 'PAID' AND plan IN ${PAYING} AND paidAt >= ?
        GROUP BY month`,
      [tashkentMonthStart(month, -5)],
    );
    const dailyMap = new Map(daily.map((r) => [str(r.day), r]));
    const days: { day: string; amount: number; count: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86_400_000);
      const day = tashkentParts(date).date;
      const row = dailyMap.get(day);
      days.push({
        day,
        amount: this.num(row, 'amount'),
        count: this.num(row, 'n'),
      });
    }
    const monthlyMap = new Map(monthly.map((r) => [str(r.month), r]));
    const months: { month: string; amount: number; count: number }[] = [];
    const [y = 2026, m = 1] = month.split('-').map(Number);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const row = monthlyMap.get(key);
      months.push({
        month: key,
        amount: this.num(row, 'amount'),
        count: this.num(row, 'n'),
      });
    }

    // To‘lov usullari (shu oy) va so‘nggi 30 kunlik «voronka»: boshlangan → to‘langan / bekor / ochiq.
    const providerRows: Row[] = await this.dataSource.query(
      `SELECT provider, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM parent_payments
        WHERE status = 'PAID' AND plan IN ${PAYING} AND paidAt >= ? GROUP BY provider`,
      [monthStart],
    );
    const funnelRows: Row[] = await this.dataSource.query(
      `SELECT status, (createdAt < ?) AS old, COUNT(*) AS n FROM parent_payments
        WHERE plan IN ${PAYING} AND createdAt >= ? GROUP BY status, old`,
      [
        new Date(Date.now() - 3600_000),
        new Date(todayStart.getTime() - 29 * 86_400_000),
      ],
    );
    const funnel = { started: 0, paid: 0, failed: 0, abandoned: 0, open: 0 };
    for (const row of funnelRows) {
      const n = this.num(row, 'n');
      const status = str(row.status);
      funnel.started += n;
      if (status === 'PAID') funnel.paid += n;
      else if (status === 'FAILED') funnel.failed += n;
      else if (Number(row.old) === 1) funnel.abandoned += n;
      else funnel.open += n;
    }
    const connected = this.num(k, 'connected');
    const paying = this.num(k, 'paying');
    const paymentsMonth = this.num(k, 'paymentsMonth');
    return {
      enabled: config.enabled,
      freeLimit: config.freeLimit,
      parents: {
        connected,
        blocked: this.num(k, 'blocked'),
        paying,
        granted: this.num(k, 'granted'),
        expiring: this.num(k, 'expiring'),
        limitHit: this.num(k, 'limitHit'),
        conversion:
          connected > 0 ? Math.round((paying / connected) * 1000) / 10 : 0,
      },
      revenue: {
        today: this.num(k, 'revenueToday'),
        month: this.num(k, 'revenueMonth'),
        prevMonth: this.num(k, 'revenuePrev'),
        total: this.num(k, 'revenueTotal'),
        paymentsMonth,
        monthPlans: this.num(k, 'monthPlans'),
        yearPlans: this.num(k, 'yearPlans'),
        average:
          paymentsMonth > 0
            ? Math.round(this.num(k, 'revenueMonth') / paymentsMonth)
            : 0,
        failedWeek: this.num(k, 'failedWeek'),
      },
      providers: providerRows.map((row) => ({
        provider: str(row.provider),
        count: this.num(row, 'n'),
        amount: this.num(row, 'amount'),
      })),
      funnel,
      messages: { sentMonth: sent, blockedByLimitMonth: blockedByLimit },
      days,
      months,
    };
  }

  /**
   * To‘lovlar tarixi: filtr (holat, usul, tarif, sana, qidiruv, ota-ona), sahifalash va jamlama.
   * Telefon va Telegram ID to‘liq (marshrut faqat bosh administrator uchun).
   */
  async payments(filters: Record<string, unknown>) {
    const page = Math.max(1, Math.trunc(Number(filters.page)) || 1);
    const limit = Math.min(
      100,
      Math.max(5, Math.trunc(Number(filters.limit)) || 25),
    );
    const where: string[] = ['1 = 1'];
    const params: unknown[] = [];
    const day = (value: unknown): string | null =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? value
        : null;
    const from = day(filters.from);
    const to = day(filters.to);
    if (from) {
      where.push('p.createdAt >= ?');
      params.push(tashkentDayStart(from));
    }
    if (to) {
      where.push('p.createdAt < ?');
      params.push(new Date(tashkentDayStart(to).getTime() + 86_400_000));
    }
    const plan = str(filters.plan ?? '');
    if (['MONTH', 'YEAR', 'GRANT'].includes(plan)) {
      where.push('p.plan = ?');
      params.push(plan);
    }
    const provider = str(filters.provider ?? '');
    if (provider === 'MANUAL') where.push("p.plan = 'GRANT'");
    else if (provider === 'CLICK' || provider === 'TELEGRAM') {
      where.push("p.plan <> 'GRANT' AND p.provider = ?");
      params.push(provider);
    }
    const linkId = Math.trunc(Number(filters.linkId));
    if (Number.isInteger(linkId) && linkId > 0) {
      where.push('p.linkId = ?');
      params.push(linkId);
    }
    const q = str(filters.q ?? '')
      .trim()
      .slice(0, 60);
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (digits.length >= 3 && digits.length === q.replace(/\s/g, '').length) {
        where.push(
          '(l.phoneKey LIKE ? OR l.telegramUserId = ? OR p.clickTransId = ? OR p.id = ?)',
        );
        params.push(`%${digits}`, digits, digits, digits);
      } else {
        where.push(
          `EXISTS (SELECT 1 FROM person_guardians g JOIN persons c ON c.id = g.personId
                    WHERE g.phoneKey = l.phoneKey AND (c.lastName LIKE ? OR c.firstName LIKE ?))`,
        );
        const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
        params.push(like, like);
      }
    }
    const baseWhere = where.join(' AND ');
    const base = `FROM parent_payments p JOIN parent_telegram_links l ON l.id = p.linkId`;

    // Holat bo‘yicha sonlar (holat filtrisiz) va jamlama.
    const counts: Row[] = await this.dataSource.query(
      `SELECT CASE WHEN p.status IN ('CREATED', 'PREPARED') THEN 'PENDING' ELSE p.status END AS status,
              COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS amount
         ${base} WHERE ${baseWhere} GROUP BY 1`,
      params,
    );
    const summary: Record<string, { count: number; amount: number }> = {};
    for (const row of counts)
      summary[str(row.status)] = {
        count: this.num(row, 'n'),
        amount: this.num(row, 'amount'),
      };

    const status = str(filters.status ?? '');
    const rowWhere = [baseWhere];
    const rowParams = [...params];
    if (status === 'PAID' || status === 'FAILED') {
      rowWhere.push('p.status = ?');
      rowParams.push(status);
    } else if (status === 'PENDING')
      rowWhere.push("p.status IN ('CREATED', 'PREPARED')");
    const total =
      summary[status]?.count ??
      Object.values(summary).reduce((sum, item) => sum + item.count, 0);

    const rows: Row[] = await this.dataSource.query(
      `SELECT p.id, p.linkId, p.plan, p.amount, p.status, p.provider, p.clickTransId,
              p.providerChargeId, p.telegramChargeId, p.periodStart, p.periodEnd, p.createdAt, p.paidAt,
              l.phoneKey, l.telegramUserId, l.blockedAt
         ${base} WHERE ${rowWhere.join(' AND ')}
        ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...rowParams, limit, (page - 1) * limit],
    );

    // Farzandlar (har ota-ona uchun 3 tagacha) va ularning maktabi.
    const keys = [
      ...new Set(rows.map((r) => str(r.phoneKey ?? '')).filter(Boolean)),
    ];
    const children = new Map<
      string,
      { name: string; place: string | null }[]
    >();
    const childCount = new Map<string, number>();
    if (keys.length > 0) {
      const kids: Row[] = await this.dataSource.query(
        `SELECT g.phoneKey, c.lastName, c.firstName,
                (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', sc.name), ''))
                   FROM school_memberships m JOIN schools s ON s.id = m.schoolId
                   LEFT JOIN school_classes sc ON sc.id = m.classId
                  WHERE m.personId = c.id AND m.type = 'STUDENT'
                  ORDER BY m.startDate DESC LIMIT 1) AS place
           FROM person_guardians g JOIN persons c ON c.id = g.personId AND c.deletedAt IS NULL
          WHERE g.phoneKey IN (${keys.map(() => '?').join(',')})
          ORDER BY c.lastName, c.firstName`,
        keys,
      );
      for (const kid of kids) {
        const key = str(kid.phoneKey);
        childCount.set(key, (childCount.get(key) ?? 0) + 1);
        const list = children.get(key) ?? [];
        if (list.length < 3)
          list.push({
            name: `${str(kid.lastName ?? '')} ${str(kid.firstName ?? '')}`.trim(),
            place: kid.place === null ? null : str(kid.place),
          });
        children.set(key, list);
      }
    }
    return {
      data: rows.map((row) => {
        const key = str(row.phoneKey ?? '');
        const manual = str(row.plan) === 'GRANT';
        return {
          id: this.num(row, 'id'),
          linkId: this.num(row, 'linkId'),
          plan: str(row.plan),
          amount: this.num(row, 'amount'),
          status: ['CREATED', 'PREPARED'].includes(str(row.status))
            ? 'PENDING'
            : str(row.status),
          provider: manual ? 'MANUAL' : str(row.provider),
          clickTransId:
            row.clickTransId === null ? null : str(row.clickTransId),
          chargeId:
            row.providerChargeId === null || row.providerChargeId === undefined
              ? null
              : str(row.providerChargeId),
          periodStart: row.periodStart ?? null,
          periodEnd: row.periodEnd ?? null,
          createdAt: row.createdAt,
          paidAt: row.paidAt ?? null,
          phone:
            key.length === 9
              ? `+998 ${key.slice(0, 2)} ${key.slice(2, 5)} ${key.slice(5, 7)} ${key.slice(7)}`
              : null,
          telegramId:
            row.telegramUserId === null || row.telegramUserId === undefined
              ? null
              : str(row.telegramUserId),
          parentBlocked: row.blockedAt !== null && row.blockedAt !== undefined,
          children: children.get(key) ?? [],
          childCount: childCount.get(key) ?? 0,
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary,
    };
  }

  /** Maktab kesimi: o‘quvchilar, ulangan ota-onalar, obunachilar, limitga yetganlar. */
  async schools(rawQuery?: unknown) {
    const config = await this.billing.config();
    const month = tashkentParts(new Date()).date.slice(0, 7);
    const q = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, 100) : '';
    const rows: Row[] = await this.dataSource.query(
      `SELECT s.id, s.name, d.name AS district,
              COUNT(DISTINCT m.personId) AS students,
              COUNT(DISTINCT l.id) AS connected,
              COUNT(DISTINCT CASE WHEN sub.linkId IS NOT NULL THEN l.id END) AS paid,
              COUNT(DISTINCT CASE WHEN sub.linkId IS NULL AND u.used >= ? THEN l.id END) AS limitHit
         FROM schools s
         JOIN districts d ON d.id = s.districtId
         LEFT JOIN school_memberships m ON m.schoolId = s.id AND m.type = 'STUDENT'
              AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
         LEFT JOIN person_guardians g ON g.personId = m.personId AND g.phoneKey IS NOT NULL
         LEFT JOIN parent_telegram_links l ON l.phoneKey = g.phoneKey AND l.blockedAt IS NULL
         LEFT JOIN (SELECT DISTINCT linkId FROM parent_payments WHERE status = 'PAID' AND periodEnd > UTC_TIMESTAMP(3)) sub ON sub.linkId = l.id
         LEFT JOIN parent_usage u ON u.linkId = l.id AND u.month = ?
        ${q ? 'WHERE s.name LIKE ?' : ''}
        GROUP BY s.id, s.name, d.name
        ORDER BY connected DESC, s.name
        LIMIT 500`,
      q
        ? [config.freeLimit, month, `%${q.replace(/[%_]/g, '')}%`]
        : [config.freeLimit, month],
    );
    return rows.map((row) => {
      const students = this.num(row, 'students');
      const connected = this.num(row, 'connected');
      const paid = this.num(row, 'paid');
      return {
        schoolId: this.num(row, 'id'),
        name: str(row.name),
        district: str(row.district),
        students,
        connected,
        connectedPercent:
          students > 0 ? Math.round((connected / students) * 100) : 0,
        paid,
        conversion: connected > 0 ? Math.round((paid / connected) * 100) : 0,
        limitHit: this.num(row, 'limitHit'),
      };
    });
  }

  /** Ota-onalar ro‘yxati: filtr, maktab, qidiruv (telefon oxiri yoki farzand ismi). Telefon niqoblanadi. */
  async parents(query: {
    page?: unknown;
    limit?: unknown;
    filter?: unknown;
    schoolId?: unknown;
    q?: unknown;
  }) {
    const config = await this.billing.config();
    const month = tashkentParts(new Date()).date.slice(0, 7);
    const page = Math.max(1, Math.min(Number(query.page) || 1, 100_000));
    const limit = Math.max(1, Math.min(Number(query.limit) || 20, 100));
    const filter: ParentFilter = FILTERS.includes(query.filter as ParentFilter)
      ? (query.filter as ParentFilter)
      : 'ALL';
    const schoolId = Number(query.schoolId) > 0 ? Number(query.schoolId) : 0;
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 60) : '';

    const where: string[] = ['l.phoneKey IS NOT NULL', 'l.blockedAt IS NULL'];
    const params: unknown[] = [];
    if (filter === 'PAID') where.push(ACTIVE);
    if (filter === 'FREE') where.push(`NOT ${ACTIVE}`);
    if (filter === 'LIMIT') {
      where.push(`NOT ${ACTIVE}`, 'COALESCE(u.used, 0) >= ?');
      params.push(config.freeLimit);
    }
    if (filter === 'EXPIRING')
      where.push(
        `(SELECT MAX(p.periodEnd) FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID') BETWEEN UTC_TIMESTAMP(3) AND DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY)`,
      );
    if (filter === 'EXPIRED')
      where.push(
        `NOT ${ACTIVE}`,
        `EXISTS (SELECT 1 FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID')`,
      );
    if (schoolId) {
      where.push(
        `EXISTS (SELECT 1 FROM person_guardians g JOIN school_memberships m ON m.personId = g.personId AND m.type = 'STUDENT'
                  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
                 WHERE g.phoneKey = l.phoneKey AND m.schoolId = ?)`,
      );
      params.push(schoolId);
    }
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (
        digits.length >= 3 &&
        digits.length === q.replace(/[\s+()-]/g, '').length
      ) {
        where.push('l.phoneKey LIKE ?');
        params.push(`%${digits.slice(-9)}`);
      } else {
        const like = `%${q.replace(/[%_!]/g, '')}%`;
        where.push(
          `EXISTS (SELECT 1 FROM person_guardians g JOIN persons p2 ON p2.id = g.personId AND p2.deletedAt IS NULL
                   WHERE g.phoneKey = l.phoneKey AND (p2.firstName LIKE ? OR p2.lastName LIKE ?))`,
        );
        params.push(like, like);
      }
    }
    const from = `FROM parent_telegram_links l LEFT JOIN parent_usage u ON u.linkId = l.id AND u.month = ? WHERE ${where.join(' AND ')}`;
    const baseParams = [month, ...params];

    const [{ total } = { total: 0 }]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total ${from}`,
      baseParams,
    );
    const rows: Row[] = await this.dataSource.query(
      `SELECT l.id, l.phoneKey, l.language, l.createdAt, COALESCE(u.used, 0) AS used,
              (SELECT MAX(p.periodEnd) FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID' AND p.periodEnd > UTC_TIMESTAMP(3)) AS activeUntil,
              (SELECT p.plan FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID' ORDER BY p.id DESC LIMIT 1) AS lastPlan,
              (SELECT MAX(p.paidAt) FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID') AS lastPaidAt,
              (SELECT COALESCE(SUM(p.amount), 0) FROM parent_payments p WHERE p.linkId = l.id AND p.status = 'PAID') AS totalPaid
         ${from}
        ORDER BY (activeUntil IS NULL), activeUntil DESC, l.id DESC
        LIMIT ? OFFSET ?`,
      [...baseParams, limit, (page - 1) * limit],
    );

    const keys = rows.map((row) => str(row.phoneKey));
    const kids: Row[] =
      keys.length === 0
        ? []
        : await this.dataSource.query(
            `SELECT g.phoneKey, p.firstName, p.lastName, s.name AS school, c.name AS className
               FROM person_guardians g
               JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
               JOIN school_memberships m ON m.personId = p.id AND m.type = 'STUDENT'
                    AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
               JOIN schools s ON s.id = m.schoolId
               LEFT JOIN school_classes c ON c.id = m.classId
              WHERE g.phoneKey IN (?)`,
            [keys],
          );
    const byKey = new Map<
      string,
      { name: string; school: string; className: string | null }[]
    >();
    for (const kid of kids) {
      const key = str(kid.phoneKey);
      const list = byKey.get(key) ?? [];
      if (
        !list.some(
          (item) =>
            item.name === `${str(kid.lastName)} ${str(kid.firstName)}`.trim(),
        )
      )
        list.push({
          name: `${str(kid.lastName)} ${str(kid.firstName)}`.trim(),
          school: str(kid.school),
          className: kid.className === null ? null : str(kid.className),
        });
      byKey.set(key, list);
    }
    return {
      page,
      limit,
      total: Number(total),
      totalPages: Math.ceil(Number(total) / limit),
      freeLimit: config.freeLimit,
      items: rows.map((row) => ({
        id: this.num(row, 'id'),
        phone: maskPhone(str(row.phoneKey)),
        language: str(row.language),
        connectedAt: row.createdAt,
        used: Math.min(this.num(row, 'used'), config.freeLimit),
        activeUntil: row.activeUntil ?? null,
        lastPlan: row.lastPlan === null ? null : str(row.lastPlan),
        lastPaidAt: row.lastPaidAt ?? null,
        totalPaid: this.num(row, 'totalPaid'),
        children: (byKey.get(str(row.phoneKey)) ?? []).slice(0, 6),
      })),
    };
  }

  /** Qo‘lda bepul obuna berish (yordam uchun). Tushumga kirmaydi; kim berganligi yoziladi. */
  async grant(linkId: number, rawDays: unknown, userId: number) {
    const days = Number(rawDays);
    if (![7, 30, 90, 365].includes(days))
      throw new BadRequestException(
        'Muddat 7, 30, 90 yoki 365 kun bo‘lishi kerak',
      );
    const [link]: Row[] = await this.dataSource.query(
      'SELECT id FROM parent_telegram_links WHERE id = ?',
      [linkId],
    );
    if (!link) throw new NotFoundException('Ota-ona topilmadi');
    const until = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        'SELECT id FROM parent_telegram_links WHERE id = ? FOR UPDATE',
        [linkId],
      );
      const [current]: Row[] = await manager.query(
        `SELECT MAX(periodEnd) AS until FROM parent_payments
          WHERE linkId = ? AND status = 'PAID' AND periodEnd > UTC_TIMESTAMP(3)`,
        [linkId],
      );
      const start = current?.until
        ? new Date(current.until as Date)
        : new Date();
      const result = await manager.query<{ insertId: number }>(
        `INSERT INTO parent_payments (linkId, plan, amount, status, periodStart, periodEnd, paidAt, providerChargeId)
         VALUES (?, 'GRANT', 0, 'PAID', ?, DATE_ADD(?, INTERVAL ? DAY), UTC_TIMESTAMP(3), ?)`,
        [linkId, start, start, days, `admin:${userId}`],
      );
      const [row]: Row[] = await manager.query(
        'SELECT periodEnd FROM parent_payments WHERE id = ?',
        [Number(result.insertId)],
      );
      return row?.periodEnd ?? null;
    });
    return { linkId, days, until };
  }
}
