import { tashkentDayStart } from './tashkent-time';

export const MESSAGE_KINDS = [
  'ARRIVED',
  'LEFT',
  'ABSENT',
  'EXCUSE',
  'BROADCAST',
];
export const MESSAGE_STATUSES = ['SENT', 'PENDING', 'FAILED', 'SKIPPED'];

export interface MessageFilterInput {
  status?: unknown;
  kind?: unknown;
  schoolId?: unknown;
  from?: unknown;
  to?: unknown;
  q?: unknown;
  reason?: unknown;
}

/** Jadval va ulanishlar (jurnal ro‘yxati va Excel eksport uchun bir xil). */
export const MESSAGE_FROM = `FROM parent_messages m
         JOIN parent_telegram_links l ON l.id = m.linkId
         LEFT JOIN persons p ON p.id = m.personId`;

export interface MessageFilter {
  /** Holat filtrisiz shart (holat bo‘yicha sonlar uchun). */
  baseWhere: string;
  baseParams: unknown[];
  /** Holat filtri bilan to‘liq shart. */
  where: string;
  params: unknown[];
  /** Tozalangan filtrlar (eksport parametrlari sifatida saqlanadi). */
  clean: Record<string, string | number>;
}

const day = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

/** Jurnal filtrlarini tekshiradi va SQL shartiga aylantiradi. */
export function buildMessageFilter(filters: MessageFilterInput): MessageFilter {
  const where: string[] = ['1 = 1'];
  const params: unknown[] = [];
  const clean: Record<string, string | number> = {};

  const from = day(filters.from);
  const to = day(filters.to);
  if (from) {
    where.push('m.createdAt >= ?');
    params.push(tashkentDayStart(from));
    clean.from = from;
  }
  if (to) {
    const end = tashkentDayStart(to);
    where.push('m.createdAt < ?');
    params.push(new Date(end.getTime() + 24 * 3600_000));
    clean.to = to;
  }
  if (
    typeof filters.kind === 'string' &&
    MESSAGE_KINDS.includes(filters.kind)
  ) {
    where.push('m.kind = ?');
    params.push(filters.kind);
    clean.kind = filters.kind;
  }
  const school = Math.trunc(Number(filters.schoolId));
  if (Number.isInteger(school) && school > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM school_memberships sm WHERE sm.personId = m.personId AND sm.type = 'STUDENT' AND sm.schoolId = ?)`,
    );
    params.push(school);
    clean.schoolId = school;
  }
  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 60) : '';
  if (q) {
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3 && digits.length === q.replace(/\s/g, '').length) {
      // Telefon oxiri yoki (6+ raqam bo‘lsa) aniq Telegram ID.
      if (digits.length >= 6) {
        where.push('(l.phoneKey LIKE ? OR l.telegramUserId = ?)');
        params.push(`%${digits}`, digits);
      } else {
        where.push('l.phoneKey LIKE ?');
        params.push(`%${digits}`);
      }
    } else {
      where.push('(p.lastName LIKE ? OR p.firstName LIKE ?)');
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      params.push(like, like);
    }
    clean.q = q;
  }
  // Xato/o‘tkazib yuborish sababi bo‘yicha (xulosa jadvalidagi sabab bosilganda).
  if (typeof filters.reason === 'string' && filters.reason.trim()) {
    const reason = filters.reason.trim().slice(0, 120);
    where.push('LEFT(m.error, 120) = ?');
    params.push(reason);
    clean.reason = reason;
  }
  const baseWhere = where.join(' AND ');
  const baseParams = [...params];

  if (
    typeof filters.status === 'string' &&
    MESSAGE_STATUSES.includes(filters.status)
  ) {
    where.push('m.status = ?');
    params.push(filters.status);
    clean.status = filters.status;
  }
  return { baseWhere, baseParams, where: where.join(' AND '), params, clean };
}
