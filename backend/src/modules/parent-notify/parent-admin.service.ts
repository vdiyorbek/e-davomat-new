import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ParentEntryHealthService } from './parent-entry-health.service';
import { ParentSenderService } from './parent-sender.service';
import { ParentNotifyService, tashkentParts } from './parent-notify.service';
import { tashkentDayStart } from './tashkent-time';
import {
  TelegramApiService,
  TelegramError,
  telegramConfig,
} from './telegram-api.service';
import { str } from './str';
import {
  buildMessageFilter,
  MESSAGE_FROM,
  MESSAGE_STATUSES,
} from './parent-message-filter';

type Row = Record<string, unknown>;

/** Xabar bilan ketgan rasm turi: 'EVENT' — turniket rasmi, 'PROFILE' — o‘quvchi rasmi, null — rasm yo‘q. */
function photoSource(
  kind: string,
  row: Row,
  payload: Record<string, unknown>,
): 'EVENT' | 'PROFILE' | null {
  if (row.withPhoto !== null && row.withPhoto !== undefined) {
    const value = Number(row.withPhoto);
    return value === 2 ? 'EVENT' : value === 1 ? 'PROFILE' : null;
  }
  // Saqlanmagan (hali yuborilmagan yoki eski): taxminiy.
  if (!['ARRIVED', 'LEFT', 'ABSENT'].includes(kind)) return null;
  if (payload.eventId && (kind === 'ARRIVED' || kind === 'LEFT'))
    return 'EVENT';
  return Number(row.hasPhoto) === 1 ? 'PROFILE' : null;
}

@Injectable()
export class ParentAdminService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly parents: ParentNotifyService,
    private readonly entry: ParentEntryHealthService,
    private readonly sender: ParentSenderService,
  ) {}

  /** Bot sozlamasi va umumiy sonlar (token qaytarilmaydi). */
  /** Rasm orqali ulash urinishlari (yuz tanish): chegarani to‘g‘rilash va nazorat uchun. */
  async faceAttempts(pageRaw?: unknown, limitRaw?: unknown) {
    const limit = Math.min(Math.max(Number(limitRaw) || 10, 1), 50);
    const page = Math.max(Number(pageRaw) || 1, 1);
    const [{ total }]: Row[] = await this.dataSource.query(
      'SELECT COUNT(*) AS total FROM face_link_attempts',
    );
    const rows: Row[] = await this.dataSource.query(
      `SELECT a.id, a.telegramUserId, a.phoneKey, a.birthDate, a.candidates, a.best, a.second, a.outcome, a.createdAt, a.top,
              p.lastName, p.firstName,
              (SELECT l.id FROM parent_telegram_links l WHERE l.telegramUserId = a.telegramUserId AND l.phoneKey IS NOT NULL LIMIT 1) AS linkId
         FROM face_link_attempts a LEFT JOIN persons p ON p.id = a.personId
        ORDER BY a.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    );
    const data = rows.map((row) => ({
      id: Number(row.id),
      createdAt: row.createdAt,
      linkId:
        row.linkId === null || row.linkId === undefined
          ? null
          : Number(row.linkId),
      telegramId: str(row.telegramUserId),
      phone:
        str(row.phoneKey ?? '').length === 9
          ? `+998 ${str(row.phoneKey).slice(0, 2)} ${str(row.phoneKey).slice(2, 5)} ${str(row.phoneKey).slice(5, 7)} ${str(row.phoneKey).slice(7)}`
          : null,
      birthDate: row.birthDate,
      candidates: Number(row.candidates),
      best: row.best === null ? null : Number(row.best),
      second: row.second === null ? null : Number(row.second),
      outcome: str(row.outcome),
      top: (() => {
        try {
          return typeof row.top === 'string'
            ? (JSON.parse(row.top) as {
                id: number;
                name: string;
                sim: number;
              }[])
            : [];
        } catch {
          return [];
        }
      })(),
      student: row.lastName
        ? `${str(row.lastName)} ${str(row.firstName ?? '')}`.trim()
        : null,
    }));
    return {
      data,
      total: Number(total),
      page,
      limit,
      totalPages: Math.max(Math.ceil(Number(total) / limit), 1),
    };
  }

  async status() {
    const config = telegramConfig();
    let bot: { username: string | null } | null = null;
    let webhook: {
      url: string;
      pending: number;
      lastError: string | null;
      lastErrorAt: string | null;
      lastErrorOld: boolean;
    } | null = null;
    let error: string | null = null;
    if (this.telegram.configured) {
      try {
        const me = await this.telegram.call<{ username?: string }>('getMe');
        bot = { username: me.username ?? null };
        const info = await this.telegram.call<{
          url?: string;
          pending_update_count?: number;
          last_error_message?: string;
          last_error_date?: number;
        }>('getWebhookInfo');
        webhook = {
          url: info.url ?? '',
          pending: info.pending_update_count ?? 0,
          lastError: info.last_error_message ?? null,
          lastErrorAt: info.last_error_date
            ? new Date(info.last_error_date * 1000).toISOString()
            : null,
          // 15 daqiqadan eski xato — hozir ishlayotgan bo‘lishi mumkin.
          lastErrorOld:
            !!info.last_error_date &&
            Date.now() - info.last_error_date * 1000 > 15 * 60_000,
        };
      } catch (caught) {
        error =
          caught instanceof TelegramError
            ? caught.message
            : 'Telegramga ulanib bo‘lmadi';
      }
    }
    const [links]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total, SUM(blockedAt IS NOT NULL) AS blocked, SUM(phoneKey IS NOT NULL) AS withPhone
         FROM parent_telegram_links`,
    );
    const today: Row[] = await this.dataSource.query(
      `SELECT status, COUNT(*) AS total FROM parent_messages WHERE createdAt >= ? GROUP BY status`,
      [tashkentDayStart(tashkentParts(new Date()).date)],
    );
    return {
      configured: this.telegram.configured,
      hasPublicUrl: config.publicUrl.startsWith('https://'),
      publicUrl: config.publicUrl || null,
      bot,
      webhook,
      error,
      links: {
        total: Number(links?.total ?? 0),
        blocked: Number(links?.blocked ?? 0),
        withPhone: Number(links?.withPhone ?? 0),
      },
      messagesToday: Object.fromEntries(
        today.map((row) => [str(row.status), Number(row.total)]),
      ),
    };
  }

  /** Webhook va bot buyruqlarini o‘rnatadi. */
  async setupWebhook() {
    const config = telegramConfig();
    if (!this.telegram.configured) {
      throw new BadRequestException(
        'Telegram token yoki maxfiy so‘z sozlanmagan (Tizim sozlamalari → Telegram bot ulanishi)',
      );
    }
    if (!config.publicUrl.startsWith('https://')) {
      throw new BadRequestException(
        'Ommaviy manzil (https://…) sozlanmagan (Tizim sozlamalari → Telegram bot ulanishi)',
      );
    }
    await this.telegram.call('setWebhook', {
      url: `${config.publicUrl}/api/telegram/webhook`,
      secret_token: config.secret,
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
    });
    await this.telegram
      .call('setMyCommands', {
        commands: [
          { command: 'start', description: 'Boshlash / Start' },
          {
            command: 'davomat',
            description: 'Davomat rasmi / Attendance card',
          },
          { command: 'settings', description: 'Xabarnomalar / Notifications' },
          { command: 'lang', description: 'Til / Language' },
          { command: 'support', description: 'Yordam / Support' },
        ],
      })
      .catch(() => undefined);
    // Pastdagi eski klaviatura o‘rniga chap pastdagi menyu tugmasi: Ota-onalar kabineti (Mini App).
    await this.telegram
      .call('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Kabinet',
          web_app: { url: `${config.publicUrl}/parent` },
        },
      })
      .catch(() => undefined);
    return this.status();
  }

  async schools() {
    const rows: Row[] = await this.dataSource.query(
      `SELECT ps.schoolId, ps.enabled, TIME_FORMAT(ps.defaultAbsentTime, '%H:%i') AS absentTime,
              ps.graceMinutes, ps.showEventPhotos, s.name, d.name AS district,
              (SELECT COUNT(*) FROM school_memberships m
                WHERE m.schoolId = ps.schoolId AND m.type = 'STUDENT'
                  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))) AS students,
              (SELECT COUNT(DISTINCT l.id) FROM school_memberships m
                 JOIN person_guardians g ON g.personId = m.personId
                 JOIN parent_telegram_links l ON l.phoneKey = g.phoneKey
                WHERE m.schoolId = ps.schoolId AND m.type = 'STUDENT'
                  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))) AS linked,
              (SELECT COUNT(DISTINCT l.id) FROM school_memberships m
                 JOIN person_guardians g ON g.personId = m.personId
                 JOIN parent_telegram_links l ON l.phoneKey = g.phoneKey
                 JOIN parent_payments pay ON pay.linkId = l.id AND pay.status = 'PAID' AND pay.periodEnd > UTC_TIMESTAMP(3)
                WHERE m.schoolId = ps.schoolId AND m.type = 'STUDENT'
                  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))) AS paid
         FROM parent_notification_schools ps
         JOIN schools s ON s.id = ps.schoolId JOIN districts d ON d.id = s.districtId
        ORDER BY s.name`,
    );
    // Har maktab uchun kirish terminali ishonchlimi (aks holda «kelmadi» xabarlari to‘xtatiladi).
    const entries = await Promise.all(
      rows.map((row) => this.entry.assess(Number(row.schoolId))),
    );
    return rows.map((row, index) => ({
      schoolId: Number(row.schoolId),
      name: row.name,
      district: row.district,
      enabled: Number(row.enabled) === 1,
      absentTime: row.absentTime,
      graceMinutes: Number(row.graceMinutes),
      showEventPhotos: Number(row.showEventPhotos) === 1,
      students: Number(row.students),
      linked: Number(row.linked),
      paid: Number(row.paid),
      entry: {
        ok: entries[index]?.ok ?? true,
        reason: entries[index]?.reason ?? 'OK',
        terminals: entries[index]?.terminals ?? 0,
        unreliable: entries[index]?.unreliable ?? 0,
      },
    }));
  }

  async saveSchool(
    schoolId: number,
    body: {
      enabled?: unknown;
      absentTime?: unknown;
      graceMinutes?: unknown;
      showEventPhotos?: unknown;
    },
  ) {
    const [school]: Row[] = await this.dataSource.query(
      'SELECT id FROM schools WHERE id = ?',
      [schoolId],
    );
    if (!school) throw new NotFoundException('Maktab topilmadi');
    const enabled = body.enabled === undefined ? true : body.enabled === true;
    const time =
      typeof body.absentTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(body.absentTime)
        ? body.absentTime
        : '09:30';
    // Berilmasa — mavjud qiymat saqlanadi (null).
    const showPhotos =
      typeof body.showEventPhotos === 'boolean'
        ? body.showEventPhotos
          ? 1
          : 0
        : null;
    const grace = Number.isInteger(body.graceMinutes)
      ? Math.min(Math.max(Number(body.graceMinutes), 0), 180)
      : 30;
    await this.dataSource.query(
      `INSERT INTO parent_notification_schools (schoolId, enabled, defaultAbsentTime, graceMinutes, showEventPhotos)
       VALUES (?, ?, ?, ?, COALESCE(?, 0))
       ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), defaultAbsentTime = VALUES(defaultAbsentTime),
                               graceMinutes = VALUES(graceMinutes),
                               showEventPhotos = COALESCE(?, showEventPhotos)`,
      [schoolId, enabled ? 1 : 0, `${time}:00`, grace, showPhotos, showPhotos],
    );
    this.parents.invalidateSchools();
    return (await this.schools()).find((item) => item.schoolId === schoolId);
  }

  /**
   * Barcha maktablar uchun yoqish. Allaqachon sozlangan maktablarning vaqti va
   * «terminal rasmi» tanlovi o‘zgarmaydi; yangilari standart qiymatlar bilan
   * qo‘shiladi (terminal rasmi — o‘chiq).
   */
  async enableAllSchools() {
    await this.dataSource.query(
      `INSERT INTO parent_notification_schools (schoolId, enabled, defaultAbsentTime, graceMinutes, showEventPhotos)
       SELECT id, 1, '09:30:00', 60, 0 FROM schools
       ON DUPLICATE KEY UPDATE enabled = 1`,
    );
    this.parents.invalidateSchools();
    const list = await this.schools();
    return {
      enabled: list.filter((item) => item.enabled).length,
      total: list.length,
    };
  }

  /** Oxirgi xabarlar (telefon yoki chat identifikatorlarisiz). */
  /** Jurnal: xabar bilan ketgan farzand rasmi (o‘quvchining joriy rasmi). */
  async messagePhoto(id: number): Promise<Buffer> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT kind, personId, payload, withPhoto, createdAt FROM parent_messages WHERE id = ?',
      [id],
    );
    if (!row) throw new NotFoundException('Xabar topilmadi');
    const payload =
      typeof row.payload === 'string'
        ? (JSON.parse(row.payload) as Record<string, unknown>)
        : ((row.payload as Record<string, unknown> | null) ?? {});
    // Yuborilgan xabarda qaysi rasm ketgani saqlangan (1 — profil, 2 — turniket); aks holda avtomatik tanlanadi.
    const stored = Number(row.withPhoto);
    const found = await this.sender.resolvePhoto(
      str(row.kind),
      payload,
      Number(row.personId),
      new Date(row.createdAt as string),
      stored === 2 ? 'EVENT' : stored === 1 ? 'PROFILE' : 'AUTO',
    );
    if (!found.photo) throw new NotFoundException('Rasm topilmadi');
    return found.photo;
  }

  /**
   * Jurnal xulosasi (bosh admin uchun): davr bo‘yicha holatlar, soatlar kesimi, turlar, sabablar,
   * kutilayotgan xabarlar va yetkazish tezligi. Davr berilmasa — bugun.
   */
  async messagesOverview(filters: { from?: unknown; to?: unknown }) {
    const today = tashkentParts(new Date()).date;
    const valid = (value: unknown): string | null =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? value
        : null;
    const from = valid(filters.from) ?? today;
    const to = valid(filters.to) ?? from;
    const filter = buildMessageFilter({ from, to });
    const where = filter.baseWhere;
    const params = filter.baseParams;
    const base = MESSAGE_FROM;

    const [
      kindRows,
      hourRows,
      reasonRows,
      pendingRows,
      reachedRows,
      latencyRows,
      blockedRows,
    ]: Row[][] = await Promise.all([
      this.dataSource.query<Row[]>(
        `SELECT m.kind, m.status, COUNT(*) AS total ${base} WHERE ${where} GROUP BY m.kind, m.status`,
        params,
      ),
      this.dataSource.query<Row[]>(
        `SELECT HOUR(DATE_ADD(COALESCE(m.sentAt, m.createdAt), INTERVAL 5 HOUR)) AS hour, m.status, COUNT(*) AS total
             ${base} WHERE ${where} GROUP BY hour, m.status`,
        params,
      ),
      this.dataSource.query<Row[]>(
        `SELECT m.status, LEFT(m.error, 120) AS reason, COUNT(*) AS total
             ${base} WHERE ${where} AND m.status IN ('FAILED', 'SKIPPED') AND m.error IS NOT NULL
            GROUP BY m.status, reason ORDER BY total DESC LIMIT 15`,
        params,
      ),
      this.dataSource.query<Row[]>(
        `SELECT COUNT(*) AS total, SUM(sendAfter <= UTC_TIMESTAMP(3)) AS due,
                  MIN(CASE WHEN sendAfter <= UTC_TIMESTAMP(3) THEN sendAfter END) AS oldestDue
             FROM parent_messages WHERE status = 'PENDING'`,
      ),
      this.dataSource.query<Row[]>(
        `SELECT COUNT(DISTINCT m.linkId) AS reached ${base} WHERE ${where} AND m.status = 'SENT'`,
        params,
      ),
      this.dataSource.query<Row[]>(
        `SELECT AVG(GREATEST(TIMESTAMPDIFF(SECOND, GREATEST(m.createdAt, m.sendAfter), m.sentAt), 0)) AS avgSeconds,
                  MAX(GREATEST(TIMESTAMPDIFF(SECOND, GREATEST(m.createdAt, m.sendAfter), m.sentAt), 0)) AS maxSeconds
             ${base} WHERE ${where} AND m.status = 'SENT' AND m.kind <> 'BROADCAST' AND m.sentAt IS NOT NULL`,
        params,
      ),
      this.dataSource.query<Row[]>(
        'SELECT COUNT(*) AS total FROM parent_telegram_links WHERE blockedAt IS NOT NULL',
      ),
    ]);

    const totals: Record<string, number> = {
      SENT: 0,
      PENDING: 0,
      FAILED: 0,
      SKIPPED: 0,
    };
    const byKind: Record<string, Record<string, number>> = {};
    for (const row of kindRows) {
      const kind = str(row.kind);
      const status = str(row.status);
      const total = Number(row.total);
      totals[status] = (totals[status] ?? 0) + total;
      (byKind[kind] ??= { SENT: 0, PENDING: 0, FAILED: 0, SKIPPED: 0 })[
        status
      ] = total;
    }
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      SENT: 0,
      PENDING: 0,
      FAILED: 0,
      SKIPPED: 0,
    }));
    for (const row of hourRows) {
      const slot = hours[Number(row.hour)];
      if (slot)
        (slot as Record<string, number>)[str(row.status)] = Number(row.total);
    }
    const pending = pendingRows[0] ?? {};
    const oldestDue = pending.oldestDue
      ? new Date(pending.oldestDue as string).getTime()
      : null;
    return {
      from,
      to,
      totals,
      byKind,
      hours,
      reasons: reasonRows.map((row) => ({
        status: str(row.status),
        reason: str(row.reason ?? ''),
        count: Number(row.total),
      })),
      pending: {
        total: Number(pending.total ?? 0),
        due: Number(pending.due ?? 0),
        overdueMinutes:
          oldestDue === null
            ? 0
            : Math.max(0, Math.floor((Date.now() - oldestDue) / 60_000)),
      },
      parentsReached: Number(reachedRows[0]?.reached ?? 0),
      blockedParents: Number(blockedRows[0]?.total ?? 0),
      latency: {
        avgSeconds: Math.round(Number(latencyRows[0]?.avgSeconds ?? 0)),
        maxSeconds: Math.round(Number(latencyRows[0]?.maxSeconds ?? 0)),
      },
    };
  }

  /**
   * Xabarlar jurnali: filtr, sahifalash va har bir xabar uchun ota-onaga borgan matn, vaqtlar va holat.
   * Telefon va Telegram ID to‘liq (faqat bosh admin).
   */
  async messages(filters: {
    page?: unknown;
    limit?: unknown;
    status?: unknown;
    kind?: unknown;
    schoolId?: unknown;
    from?: unknown;
    to?: unknown;
    q?: unknown;
    reason?: unknown;
  }) {
    const page = Math.max(1, Math.trunc(Number(filters.page)) || 1);
    const limit = Math.min(
      100,
      Math.max(5, Math.trunc(Number(filters.limit)) || 25),
    );
    const filter = buildMessageFilter(filters);
    const base = MESSAGE_FROM;
    const statuses = MESSAGE_STATUSES;
    const baseWhere = filter.baseWhere;
    const baseParams = filter.baseParams;
    const where = [filter.where];
    const params = filter.params;

    // Holat bo‘yicha sonlar (holat filtri hisobga olinmaydi) va jami.
    const counts: Row[] = await this.dataSource.query(
      `SELECT m.status, COUNT(*) AS total ${base} WHERE ${baseWhere} GROUP BY m.status`,
      baseParams,
    );
    const summary = Object.fromEntries(
      statuses.map((status) => [
        status,
        Number(counts.find((row) => row.status === status)?.total ?? 0),
      ]),
    );
    const [{ total } = { total: 0 }]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total ${base} WHERE ${where.join(' AND ')}`,
      params,
    );

    const rows: Row[] = await this.dataSource.query(
      `SELECT m.id, m.kind, m.status, m.attempts, m.error, m.createdAt, m.sendAfter, m.sentAt,
              m.payload, m.sentText, m.withPhoto, l.phoneKey, l.language, l.blockedAt, l.telegramUserId, l.chatId,
              p.lastName, p.firstName, (p.photoUrl IS NOT NULL) AS hasPhoto,
              (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), ''))
                 FROM school_memberships sm JOIN schools s ON s.id = sm.schoolId
                 LEFT JOIN school_classes c ON c.id = sm.classId
                WHERE sm.personId = m.personId AND sm.type = 'STUDENT'
                ORDER BY sm.startDate DESC LIMIT 1) AS place
         ${base} WHERE ${where.join(' AND ')}
        ORDER BY m.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit],
    );

    const data = rows.map((row) => {
      const payload =
        typeof row.payload === 'string'
          ? (JSON.parse(row.payload) as Record<string, unknown>)
          : ((row.payload as Record<string, unknown> | null) ?? {});
      const key = str(row.phoneKey ?? '');
      const kind = str(row.kind);
      const text =
        typeof row.sentText === 'string' && row.sentText !== ''
          ? row.sentText
          : kind === 'BROADCAST'
            ? null
            : this.sender.previewText(kind, str(row.language ?? 'uz'), payload);
      return {
        id: Number(row.id),
        kind,
        status: str(row.status),
        attempts: Number(row.attempts),
        error: row.error ?? null,
        createdAt: row.createdAt,
        scheduledAt: row.sendAfter,
        sentAt: row.sentAt ?? null,
        student:
          `${str(row.lastName ?? '')} ${str(row.firstName ?? '')}`.trim(),
        place: row.place ?? null,
        // To‘liq telefon va Telegram ID: faqat bosh admin ko‘radi (marshrut SUPER_ADMIN uchun).
        phone:
          key.length === 9
            ? `+998 ${key.slice(0, 2)} ${key.slice(2, 5)} ${key.slice(5, 7)} ${key.slice(7)}`
            : null,
        telegramId:
          row.telegramUserId === null || row.telegramUserId === undefined
            ? null
            : str(row.telegramUserId),
        language: str(row.language ?? 'uz'),
        parentBlocked: row.blockedAt !== null && row.blockedAt !== undefined,
        text,
        /** true — aynan yuborilgan matn; false — yuborilmagan, matn taxminiy ko‘rinish. */
        textSent: typeof row.sentText === 'string' && row.sentText !== '',
        // Yuborilgan xabarda rasm bor-yo‘qligi saqlangan; saqlanmagan (eski yoki hali yuborilmagan)
        // bo‘lsa — keldi/ketdi/kelmadi xabari o‘quvchi rasmi bo‘lsa rasm bilan boradi.
        photoSource: photoSource(kind, row, payload),
        withPhoto: photoSource(kind, row, payload) !== null,
        studentHasPhoto: Number(row.hasPhoto) === 1,
      };
    });
    const count = Number(total);
    return {
      data,
      total: count,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(count / limit)),
      summary,
    };
  }
}
