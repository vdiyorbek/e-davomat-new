import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { NotificationsService } from '../notifications/notifications.service';
import { FEEDBACK_TEXTS } from './feedback-texts';
import { isParentLanguage } from './parent-texts';
import type { ParentLanguage } from './parent-texts';
import { str } from './str';
import { telegramConfig, TelegramApiService } from './telegram-api.service';
import type { ParentLink } from './telegram-init-data.guard';

type Row = Record<string, unknown>;

export const FEEDBACK_KINDS = [
  'SUGGESTION',
  'BUG',
  'QUESTION',
  'THANKS',
  'OTHER',
] as const;
export const FEEDBACK_STATUSES = [
  'NEW',
  'IN_PROGRESS',
  'RESOLVED',
  'REJECTED',
] as const;
const DAILY_LIMIT = 5;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Ota-onalarning takliflari va murojaatlari; javob faqat bosh administrator tomonidan. */
@Injectable()
export class ParentFeedbackService {
  private readonly logger = new Logger(ParentFeedbackService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────── ota-ona (Mini App) ─────────────────────────

  /** Ota-onaning o‘z murojaatlari; javobi bor va hali ko‘rmaganlari `unseen` bilan belgilanadi, ochilgach «ko‘rildi» bo‘ladi. */
  async list(link: ParentLink) {
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, kind, message, status, replyText, repliedAt, parentSeenAt, createdAt
         FROM parent_feedback WHERE linkId = ? ORDER BY id DESC LIMIT 50`,
      [link.id],
    );
    const items = rows.map((row) => ({
      id: Number(row.id),
      kind: str(row.kind),
      message: str(row.message),
      status: str(row.status),
      reply: row.replyText === null ? null : str(row.replyText),
      repliedAt: row.repliedAt ?? null,
      createdAt: row.createdAt,
      unseen: row.repliedAt !== null && row.parentSeenAt === null,
    }));
    if (items.some((item) => item.unseen))
      await this.dataSource.query(
        'UPDATE parent_feedback SET parentSeenAt = UTC_TIMESTAMP(3) WHERE linkId = ? AND repliedAt IS NOT NULL AND parentSeenAt IS NULL',
        [link.id],
      );
    return items;
  }

  /** Mini App menyusidagi belgi uchun: ota-ona hali ko‘rmagan javoblar soni. */
  async unseenCount(linkId: number): Promise<number> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT COUNT(*) AS total FROM parent_feedback WHERE linkId = ? AND repliedAt IS NOT NULL AND parentSeenAt IS NULL',
      [linkId],
    );
    return Number(row?.total ?? 0);
  }

  async create(link: ParentLink, body: { kind?: unknown; message?: unknown }) {
    const kind = str(body.kind ?? '');
    if (!(FEEDBACK_KINDS as readonly string[]).includes(kind))
      throw new BadRequestException('Murojaat turi noto‘g‘ri');
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (message.length < 5)
      throw new BadRequestException('Matn juda qisqa (kamida 5 ta belgi)');
    if (message.length > 1000)
      throw new BadRequestException('Matn 1000 belgidan oshmasligi kerak');
    const [today]: Row[] = await this.dataSource.query(
      'SELECT COUNT(*) AS total FROM parent_feedback WHERE linkId = ? AND createdAt >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY)',
      [link.id],
    );
    if (Number(today?.total ?? 0) >= DAILY_LIMIT)
      throw new BadRequestException(
        'Bir kunda ko‘pi bilan 5 ta murojaat yuborish mumkin. Ertaga qayta urinib ko‘ring.',
      );
    const [same]: Row[] = await this.dataSource.query(
      'SELECT id FROM parent_feedback WHERE linkId = ? AND message = ? AND createdAt >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY) LIMIT 1',
      [link.id, message],
    );
    if (same)
      throw new BadRequestException('Bu murojaat allaqachon yuborilgan.');
    // Kontekst: ota-onaning birinchi farzandi maktabi va sinfi (admin qaysi maktabdan ekanini bilishi uchun).
    const [place]: Row[] = await this.dataSource.query(
      `SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), '')) AS place
         FROM person_guardians g
         JOIN school_memberships m ON m.personId = g.personId AND m.type = 'STUDENT'
         JOIN schools s ON s.id = m.schoolId
         LEFT JOIN school_classes c ON c.id = m.classId
        WHERE g.phoneKey = ? ORDER BY m.startDate DESC LIMIT 1`,
      [link.phoneKey],
    );
    const result = await this.dataSource.query<{ insertId: number }>(
      'INSERT INTO parent_feedback (linkId, kind, message, context) VALUES (?, ?, ?, ?)',
      [
        link.id,
        kind,
        message,
        place?.place ? str(place.place).slice(0, 300) : null,
      ],
    );
    const id = Number(result.insertId);
    await this.notifyAdmins(id, kind, message);
    return { id };
  }

  /** Bosh administratorlarga sayt ichidagi (va Telegram) bildirishnoma. Xatolik asosiy jarayonni to‘xtatmaydi. */
  private async notifyAdmins(
    id: number,
    kind: string,
    message: string,
  ): Promise<void> {
    try {
      const admins: Row[] = await this.dataSource.query(
        "SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND isActive = 1",
      );
      await this.notifications.notify(
        admins.map((admin) => ({
          userId: Number(admin.id),
          type: 'PARENT_FEEDBACK' as const,
          payload: { feedbackId: id, kind, preview: message.slice(0, 120) },
          dedupeKey: `parent-feedback:${id}:${Number(admin.id)}`,
        })),
      );
    } catch (error) {
      this.logger.warn(`Murojaat bildirishnomasi: ${(error as Error).message}`);
    }
  }

  // ───────────────────────── bosh administrator ─────────────────────────

  async adminList(filters: Record<string, unknown>) {
    const page = Math.max(1, Math.trunc(Number(filters.page)) || 1);
    const limit = Math.min(
      100,
      Math.max(5, Math.trunc(Number(filters.limit)) || 25),
    );
    const where: string[] = ['1 = 1'];
    const params: unknown[] = [];
    const status = str(filters.status ?? '');
    if ((FEEDBACK_STATUSES as readonly string[]).includes(status)) {
      where.push('f.status = ?');
      params.push(status);
    }
    const kind = str(filters.kind ?? '');
    if ((FEEDBACK_KINDS as readonly string[]).includes(kind)) {
      where.push('f.kind = ?');
      params.push(kind);
    }
    if (str(filters.unread ?? '') === '1') where.push('f.readAt IS NULL');
    const q = str(filters.q ?? '')
      .trim()
      .slice(0, 60);
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (digits.length >= 3 && digits.length === q.replace(/\s/g, '').length) {
        where.push('(l.phoneKey LIKE ? OR l.telegramUserId = ?)');
        params.push(`%${digits}`, digits);
      } else {
        where.push('(f.message LIKE ? OR f.context LIKE ?)');
        const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
        params.push(like, like);
      }
    }
    const base =
      'FROM parent_feedback f JOIN parent_telegram_links l ON l.id = f.linkId';
    const counts: Row[] = await this.dataSource.query(
      `SELECT f.status, COUNT(*) AS total, SUM(f.readAt IS NULL) AS unread FROM parent_feedback f GROUP BY f.status`,
    );
    const summary: Record<string, number> = {};
    let unread = 0;
    for (const row of counts) {
      summary[str(row.status)] = Number(row.total);
      unread += Number(row.unread ?? 0);
    }
    const [totalRow]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total ${base} WHERE ${where.join(' AND ')}`,
      params,
    );
    const rows: Row[] = await this.dataSource.query(
      `SELECT f.id, f.kind, f.message, f.context, f.status, f.replyText, f.repliedAt, f.readAt, f.createdAt,
              l.phoneKey, l.telegramUserId, l.language, l.blockedAt,
              (SELECT TRIM(CONCAT(u.lastName, ' ', u.firstName)) FROM users u WHERE u.id = f.repliedByUserId) AS repliedBy
         ${base} WHERE ${where.join(' AND ')} ORDER BY f.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit],
    );
    const total = Number(totalRow?.total ?? 0);
    return {
      data: rows.map((row) => {
        const key = str(row.phoneKey ?? '');
        return {
          id: Number(row.id),
          kind: str(row.kind),
          message: str(row.message),
          context: row.context === null ? null : str(row.context),
          status: str(row.status),
          reply: row.replyText === null ? null : str(row.replyText),
          repliedAt: row.repliedAt ?? null,
          repliedBy: row.repliedBy ? str(row.repliedBy) : null,
          read: row.readAt !== null,
          createdAt: row.createdAt,
          phone:
            key.length === 9
              ? `+998 ${key.slice(0, 2)} ${key.slice(2, 5)} ${key.slice(5, 7)} ${key.slice(7)}`
              : null,
          telegramId: str(row.telegramUserId ?? ''),
          language: str(row.language ?? 'uz'),
          parentBlocked: row.blockedAt !== null && row.blockedAt !== undefined,
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary,
      unread,
    };
  }

  async adminRead(id: number) {
    await this.dataSource.query(
      'UPDATE parent_feedback SET readAt = COALESCE(readAt, UTC_TIMESTAMP(3)) WHERE id = ?',
      [id],
    );
    return { read: true };
  }

  /**
   * Javob va/yoki holat. Javob matni bo‘lsa ota-onaga Telegram xabari boradi (Mini App'dagi murojaatlar sahifasini ochadigan tugma bilan);
   * faqat holat o‘zgarsa qisqa xabar. Hech qanday o‘zgarish bo‘lmasa xato.
   */
  async adminReply(
    id: number,
    body: { text?: unknown; status?: unknown },
    userId: number,
  ) {
    const [row]: Row[] = await this.dataSource.query(
      `SELECT f.id, f.message, f.status, f.replyText, l.chatId, l.language
         FROM parent_feedback f JOIN parent_telegram_links l ON l.id = f.linkId WHERE f.id = ?`,
      [id],
    );
    if (!row) throw new NotFoundException('Murojaat topilmadi');
    const text =
      typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : '';
    const requested = str(body.status ?? '');
    const status = (FEEDBACK_STATUSES as readonly string[]).includes(requested)
      ? requested
      : text
        ? 'RESOLVED'
        : str(row.status);
    if (!text && status === str(row.status))
      throw new BadRequestException(
        'Javob matnini yozing yoki holatni o‘zgartiring',
      );
    await this.dataSource.query(
      `UPDATE parent_feedback
          SET status = ?, readAt = COALESCE(readAt, UTC_TIMESTAMP(3)),
              replyText = ${text ? '?' : 'replyText'}, repliedAt = ${text ? 'UTC_TIMESTAMP(3)' : 'repliedAt'},
              repliedByUserId = ${text ? '?' : 'repliedByUserId'}, parentSeenAt = ${text ? 'NULL' : 'parentSeenAt'}
        WHERE id = ?`,
      text ? [status, text, userId, id] : [status, id],
    );
    await this.notifyParent(row, status, text);
    return { saved: true };
  }

  private async notifyParent(
    row: Row,
    status: string,
    reply: string,
  ): Promise<void> {
    try {
      const language: ParentLanguage = isParentLanguage(row.language)
        ? row.language
        : 'uz';
      const t = FEEDBACK_TEXTS[language];
      const quote = escapeHtml(str(row.message)).slice(0, 300);
      const head = reply
        ? t.repliedTitle
        : status === 'RESOLVED'
          ? t.resolved
          : status === 'REJECTED'
            ? t.rejected
            : t.inProgress;
      let message = `${head}\n\n${t.yourMessage}\n«${quote}»`;
      if (reply) message += `\n\n${t.answer}\n${escapeHtml(reply)}`;
      const { publicUrl } = telegramConfig();
      await this.telegram.sendMessage(str(row.chatId), message, {
        ...(publicUrl.startsWith('https://')
          ? {
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: t.open,
                      web_app: {
                        url: `${publicUrl}/parent?tab=settings&page=feedback`,
                      },
                    },
                  ],
                ],
              },
            }
          : {}),
      });
    } catch (error) {
      this.logger.warn(
        `Murojaat javobi yuborilmadi: ${(error as Error).message}`,
      );
    }
  }
}
