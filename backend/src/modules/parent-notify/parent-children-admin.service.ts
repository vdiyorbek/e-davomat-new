import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { FaceMatchService } from './face-match.service';
import { isParentLanguage } from './parent-texts';
import type { ParentLanguage } from './parent-texts';
import { str } from './str';
import { TelegramApiService } from './telegram-api.service';

type Row = Record<string, unknown>;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Ota-onaga ajratish haqida Telegram xabari (kk/ky/tg — ruscha). */
const TEXTS: Record<
  'uz' | 'uz-Cyrl' | 'ru' | 'en',
  {
    detached: string;
    unlinked: string;
    approved: string;
    rejected: string;
    expired: string;
  }
> = {
  uz: {
    detached:
      'ℹ️ <b>{{name}}</b> farzandi ro‘yxatingizdan olib tashlandi. Savollar bo‘lsa, maktabga yoki Mini App’dagi «Takliflar va murojaatlar» bo‘limiga yozing.',
    unlinked:
      'ℹ️ Telegram hisobingiz ota-ona sifatida uzildi. Qayta ulanish uchun /start bosing va telefon raqamingizni ulashing.',
    approved:
      '✅ <b>{{name}}</b> farzandi profilingizga qo‘shildi. Endi uni Mini App’da ko‘rasiz.',
    rejected:
      'ℹ️ <b>{{name}}</b> farzandini qo‘shish so‘rovingiz tasdiqlanmadi. Savollar bo‘lsa, maktabga murojaat qiling.',
    expired:
      '⏳ <b>{{name}}</b> farzandini qo‘shish so‘rovingizning muddati tugadi (7 kun). Qayta urinib ko‘ring yoki maktabga murojaat qiling.',
  },
  'uz-Cyrl': {
    detached:
      'ℹ️ <b>{{name}}</b> фарзанди рўйхатингиздан олиб ташланди. Саволлар бўлса, мактабга ёки Mini App’даги «Таклифлар ва мурожаатлар» бўлимига ёзинг.',
    unlinked:
      'ℹ️ Telegram ҳисобингиз ота-она сифатида узилди. Қайта улаш учун /start босинг ва телефон рақамингизни улашинг.',
    approved:
      '✅ <b>{{name}}</b> фарзанди профилингизга қўшилди. Энди уни Mini App’да кўрасиз.',
    rejected:
      'ℹ️ <b>{{name}}</b> фарзандини қўшиш сўровингиз тасдиқланмади. Саволлар бўлса, мактабга мурожаат қилинг.',
    expired:
      '⏳ <b>{{name}}</b> фарзандини қўшиш сўровингизнинг муддати тугади (7 кун). Қайта уриниб кўринг ёки мактабга мурожаат қилинг.',
  },
  ru: {
    detached:
      'ℹ️ Ребёнок <b>{{name}}</b> убран из вашего списка. Если есть вопросы, напишите в школу или в раздел «Предложения и обращения» в Mini App.',
    unlinked:
      'ℹ️ Ваш Telegram отключён от роли родителя. Чтобы подключиться снова, нажмите /start и поделитесь номером телефона.',
    approved:
      '✅ Ребёнок <b>{{name}}</b> добавлен в ваш профиль. Теперь он виден в Mini App.',
    rejected:
      'ℹ️ Запрос на добавление ребёнка <b>{{name}}</b> не подтверждён. Если есть вопросы, обратитесь в школу.',
    expired:
      '⏳ Срок запроса на добавление ребёнка <b>{{name}}</b> истёк (7 дней). Попробуйте снова или обратитесь в школу.',
  },
  en: {
    detached:
      'ℹ️ <b>{{name}}</b> was removed from your list. If you have questions, contact the school or use “Suggestions & messages” in the Mini App.',
    unlinked:
      'ℹ️ Your Telegram was disconnected from the parent role. To connect again, press /start and share your phone number.',
    approved:
      '✅ <b>{{name}}</b> was added to your profile. You can see the child in the Mini App now.',
    rejected:
      'ℹ️ Your request to add <b>{{name}}</b> was not approved. If you have questions, contact the school.',
    expired:
      '⏳ The request to add <b>{{name}}</b> expired (7 days). Try again or contact the school.',
  },
};

const pick = (language: ParentLanguage) =>
  language === 'uz' || language === 'uz-Cyrl' || language === 'en'
    ? TEXTS[language]
    : TEXTS.ru;

/** Bosh administrator: ota-onaga ulangan farzandlarni ko‘rish va o‘zgartirish (ajratish, qo‘shish, hisobni uzish). Hammasi tarixga yoziladi. */
@Injectable()
export class ParentChildrenAdminService {
  private readonly logger = new Logger(ParentChildrenAdminService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly face: FaceMatchService,
  ) {}

  private maskedPhone(key: string): string | null {
    return key.length === 9
      ? `+998 ${key.slice(0, 2)} ${key.slice(2, 5)} ${key.slice(5, 7)} ${key.slice(7)}`
      : null;
  }

  /** Ota-onalarni qidirish; `source`: FACE (rasm orqali), PICK (ro‘yxatdan tanlagan), ADMIN. Qidiruvsiz — oxirgi o‘zgargan 30 tasi. */
  async search(filters: {
    q?: unknown;
    source?: unknown;
    page?: unknown;
    limit?: unknown;
  }) {
    const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), 50);
    const page = Math.max(Number(filters.page) || 1, 1);
    const where: string[] = ['l.phoneKey IS NOT NULL'];
    const params: unknown[] = [];
    const q = str(filters.q ?? '')
      .trim()
      .slice(0, 60);
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (digits.length >= 3 && digits.length === q.replace(/\s/g, '').length) {
        where.push('(l.phoneKey LIKE ? OR l.telegramUserId = ?)');
        params.push(`%${digits}`, digits);
      } else {
        where.push(
          `EXISTS (SELECT 1 FROM person_guardians g JOIN persons c ON c.id = g.personId
                    WHERE g.phoneKey = l.phoneKey AND (c.lastName LIKE ? OR c.firstName LIKE ?))`,
        );
        const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
        params.push(like, like);
      }
    }
    const source = str(filters.source ?? '');
    const sources: Record<string, string> = {
      FACE: "('FACE', 'FACE_PICK')",
      PICK: "('FACE_PICK')",
      ADMIN: "('ADMIN')",
    };
    if (sources[source])
      where.push(
        `EXISTS (SELECT 1 FROM parent_child_audit a WHERE a.phoneKey = l.phoneKey AND a.action = 'ATTACH' AND a.source IN ${sources[source]})`,
      );
    const rows: Row[] = await this.dataSource.query(
      `SELECT l.id, l.phoneKey, l.telegramUserId, l.blockedAt,
              (SELECT COUNT(DISTINCT g.personId) FROM person_guardians g JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
                WHERE g.phoneKey = l.phoneKey) AS childCount,
              (SELECT GROUP_CONCAT(DISTINCT CONCAT(p.lastName, ' ', p.firstName) ORDER BY CONCAT(p.lastName, ' ', p.firstName) SEPARATOR ', ')
                 FROM person_guardians g JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
                WHERE g.phoneKey = l.phoneKey) AS childNames,
              (SELECT COUNT(*) FROM parent_child_audit a WHERE a.phoneKey = l.phoneKey AND a.action = 'ATTACH' AND a.source IN ('FACE', 'FACE_PICK')) AS faceCount,
              (SELECT COUNT(*) FROM parent_child_audit a WHERE a.phoneKey = l.phoneKey AND a.action = 'ATTACH' AND a.source = 'FACE_PICK') AS pickCount,
              (SELECT MAX(a.createdAt) FROM parent_child_audit a WHERE a.phoneKey = l.phoneKey) AS lastAt
         FROM parent_telegram_links l
        WHERE ${where.join(' AND ')}
        ORDER BY lastAt DESC, l.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    const [{ total }]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM parent_telegram_links l WHERE ${where.join(' AND ')}`,
      params,
    );
    // Har bir ota-onaning farzandlari (bitta farzand — bitta yozuv, ota va ona ikkalasi bo‘lsa relations ikki qiymat).
    const keys = rows.map((row) => str(row.phoneKey));
    const kids: Row[] = keys.length
      ? await this.dataSource.query(
          `SELECT g.phoneKey, p.id, p.lastName, p.firstName,
                  GROUP_CONCAT(DISTINCT g.relation ORDER BY g.relation) AS relations,
                  (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), ''))
                     FROM school_memberships m JOIN schools s ON s.id = m.schoolId
                     LEFT JOIN school_classes c ON c.id = m.classId
                    WHERE m.personId = p.id AND m.type = 'STUDENT' ORDER BY m.startDate DESC LIMIT 1) AS place,
                  EXISTS (SELECT 1 FROM parent_hidden_children h WHERE h.phoneKey = g.phoneKey AND h.personId = p.id) AS hidden
             FROM person_guardians g JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
            WHERE g.phoneKey IN (?)
            GROUP BY g.phoneKey, p.id, p.lastName, p.firstName
            ORDER BY p.lastName, p.firstName`,
          [keys],
        )
      : [];
    const byKey = new Map<string, Record<string, unknown>[]>();
    for (const kid of kids) {
      const key = str(kid.phoneKey);
      const list = byKey.get(key) ?? [];
      if (list.length < 10)
        list.push({
          personId: Number(kid.id),
          name: `${str(kid.lastName ?? '')} ${str(kid.firstName ?? '')}`.trim(),
          relations: str(kid.relations ?? '')
            .split(',')
            .filter(Boolean),
          place: kid.place ? str(kid.place) : null,
          hidden: Number(kid.hidden) === 1,
        });
      byKey.set(key, list);
    }
    const data = rows.map((row) => ({
      id: Number(row.id),
      phone: this.maskedPhone(str(row.phoneKey)),
      telegramId: str(row.telegramUserId ?? ''),
      blocked: row.blockedAt !== null && row.blockedAt !== undefined,
      childCount: Number(row.childCount),
      childNames: row.childNames ? str(row.childNames).slice(0, 200) : '',
      children: byKey.get(str(row.phoneKey)) ?? [],
      faceCount: Number(row.faceCount),
      pickCount: Number(row.pickCount),
      lastAt: row.lastAt ?? null,
    }));
    return {
      data,
      total: Number(total),
      page,
      limit,
      totalPages: Math.max(Math.ceil(Number(total) / limit), 1),
    };
  }

  private async linkOf(linkId: number): Promise<Row> {
    const [link]: Row[] = await this.dataSource.query(
      'SELECT id, chatId, phoneKey, language, telegramUserId, blockedAt FROM parent_telegram_links WHERE id = ?',
      [linkId],
    );
    if (!link || !link.phoneKey)
      throw new NotFoundException('Ota-ona topilmadi');
    return link;
  }

  /** Ota-ona kartasi: ulanish ma’lumoti, farzandlar (qanday ulangani bilan) va so‘nggi o‘zgarishlar. */
  async detail(linkId: number) {
    const link = await this.linkOf(linkId);
    const key = str(link.phoneKey);
    const children: Row[] = await this.dataSource.query(
      `SELECT p.id, p.lastName, p.firstName, p.birthDate, g.relation,
              (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), ''))
                 FROM school_memberships m JOIN schools s ON s.id = m.schoolId
                 LEFT JOIN school_classes c ON c.id = m.classId
                WHERE m.personId = p.id AND m.type = 'STUDENT' ORDER BY m.startDate DESC LIMIT 1) AS place,
              EXISTS (SELECT 1 FROM parent_hidden_children h WHERE h.phoneKey = g.phoneKey AND h.personId = p.id) AS hidden,
              (SELECT a.source FROM parent_child_audit a WHERE a.phoneKey = g.phoneKey AND a.personId = p.id AND a.action = 'ATTACH' ORDER BY a.id DESC LIMIT 1) AS source,
              (SELECT a.createdAt FROM parent_child_audit a WHERE a.phoneKey = g.phoneKey AND a.personId = p.id AND a.action = 'ATTACH' ORDER BY a.id DESC LIMIT 1) AS attachedAt
         FROM person_guardians g JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
        WHERE g.phoneKey = ? ORDER BY p.lastName, p.firstName`,
      [key],
    );
    const history: Row[] = await this.dataSource.query(
      `SELECT a.id, a.personId, a.action, a.source, a.note, a.createdAt,
              CONCAT(p.lastName, ' ', p.firstName) AS student,
              (SELECT TRIM(CONCAT(u.lastName, ' ', u.firstName)) FROM users u WHERE u.id = a.byUserId) AS byName
         FROM parent_child_audit a LEFT JOIN persons p ON p.id = a.personId
        WHERE a.phoneKey = ? ORDER BY a.id DESC LIMIT 30`,
      [key],
    );
    return {
      id: Number(link.id),
      phone: this.maskedPhone(key),
      telegramId: str(link.telegramUserId ?? ''),
      language: str(link.language ?? 'uz'),
      blocked: link.blockedAt !== null && link.blockedAt !== undefined,
      children: children.map((row) => ({
        personId: Number(row.id),
        name: `${str(row.lastName ?? '')} ${str(row.firstName ?? '')}`.trim(),
        birthDate: row.birthDate ?? null,
        relation: str(row.relation ?? ''),
        place: row.place ? str(row.place) : null,
        hidden: Number(row.hidden) === 1,
        // Yozuv yo‘q = maktab kiritgan.
        source: row.source ? str(row.source) : 'SCHOOL',
        attachedAt: row.attachedAt ?? null,
      })),
      history: history.map((row) => ({
        id: Number(row.id),
        action: str(row.action),
        source: str(row.source),
        student: row.student ? str(row.student) : null,
        note: row.note ? str(row.note) : null,
        by: row.byName ? str(row.byName) : null,
        createdAt: row.createdAt,
      })),
    };
  }

  /** Farzand qo‘shish uchun o‘quvchini qidirish: PINFL (14 raqam) yoki familiya/ism. */
  async findStudents(rawQuery: unknown) {
    const q = str(rawQuery ?? '')
      .trim()
      .slice(0, 60);
    if (q.length < 3) return [];
    const digits = q.replace(/\D/g, '');
    const byPnfl =
      digits.length >= 10 && digits.length === q.replace(/\s/g, '').length;
    const rows: Row[] = await this.dataSource.query(
      `SELECT p.id, p.lastName, p.firstName, p.birthDate,
              (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), ''))
                 FROM school_memberships m JOIN schools s ON s.id = m.schoolId
                 LEFT JOIN school_classes c ON c.id = m.classId
                WHERE m.personId = p.id AND m.type = 'STUDENT' ORDER BY m.startDate DESC LIMIT 1) AS place
         FROM persons p
        WHERE p.deletedAt IS NULL
          AND EXISTS (SELECT 1 FROM school_memberships m WHERE m.personId = p.id AND m.type = 'STUDENT')
          AND ${byPnfl ? 'p.pnfl = ?' : '(p.lastName LIKE ? OR p.firstName LIKE ? OR CONCAT(p.lastName, " ", p.firstName) LIKE ?)'}
        ORDER BY p.lastName, p.firstName LIMIT 10`,
      byPnfl
        ? [digits]
        : (() => {
            const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
            return [like, like, like];
          })(),
    );
    return rows.map((row) => ({
      personId: Number(row.id),
      name: `${str(row.lastName ?? '')} ${str(row.firstName ?? '')}`.trim(),
      birthDate: row.birthDate ?? null,
      place: row.place ? str(row.place) : null,
    }));
  }

  private async send(
    link: Row,
    kind: 'detached' | 'unlinked',
    name = '',
  ): Promise<void> {
    try {
      const language: ParentLanguage = isParentLanguage(link.language)
        ? link.language
        : 'uz';
      const text = pick(language)[kind].replace('{{name}}', escapeHtml(name));
      await this.telegram.sendMessage(str(link.chatId), text);
    } catch (error) {
      this.logger.warn(`Ota-onaga xabar: ${(error as Error).message}`);
    }
  }

  private async audit(
    phoneKey: string,
    personId: number,
    action: string,
    source: string,
    userId: number,
    note: string | null,
  ): Promise<void> {
    await this.dataSource.query(
      'INSERT INTO parent_child_audit (phoneKey, personId, action, source, byUserId, note) VALUES (?, ?, ?, ?, ?, ?)',
      [phoneKey, personId, action, source, userId, note],
    );
  }

  /**
   * Farzandni ota-onadan ajratish. `HIDE` — faqat shu ota-onadan yashirish (maktab yozuvi o‘zgarmaydi).
   * `REMOVE` — ota-ona raqami o‘quvchining ota/ona yozuvidan o‘chiriladi; maktab kiritgan raqam uchun faqat `force` bilan.
   */
  async detach(
    linkId: number,
    personId: number,
    body: { mode?: unknown; force?: unknown; note?: unknown; notify?: unknown },
    userId: number,
  ) {
    const link = await this.linkOf(linkId);
    const key = str(link.phoneKey);
    const [child]: Row[] = await this.dataSource.query(
      `SELECT p.lastName, p.firstName,
              (SELECT a.source FROM parent_child_audit a WHERE a.phoneKey = ? AND a.personId = p.id AND a.action = 'ATTACH' ORDER BY a.id DESC LIMIT 1) AS source
         FROM persons p JOIN person_guardians g ON g.personId = p.id AND g.phoneKey = ?
        WHERE p.id = ? LIMIT 1`,
      [key, key, personId],
    );
    if (!child) throw new NotFoundException('Bu farzand ota-onaga ulanmagan');
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : null;
    const mode = body.mode === 'REMOVE' ? 'REMOVE' : 'HIDE';
    const bySchool = !child.source;
    if (mode === 'REMOVE' && bySchool && body.force !== true)
      throw new BadRequestException(
        'Bu raqamni maktab kiritgan: o‘chirish maktab ma’lumotini o‘zgartiradi. Avval «Yashirish»ni tanlang yoki tasdiq bilan o‘chiring.',
      );
    if (mode === 'REMOVE') {
      await this.dataSource.query(
        'UPDATE person_guardians SET phoneNumber = NULL WHERE personId = ? AND phoneKey = ?',
        [personId, key],
      );
      await this.dataSource.query(
        'DELETE FROM parent_hidden_children WHERE phoneKey = ? AND personId = ?',
        [key, personId],
      );
    } else {
      await this.dataSource.query(
        'INSERT IGNORE INTO parent_hidden_children (phoneKey, personId) VALUES (?, ?)',
        [key, personId],
      );
    }
    await this.audit(
      key,
      personId,
      mode === 'REMOVE' ? 'DETACH' : 'HIDE',
      'ADMIN',
      userId,
      note,
    );
    if (body.notify === true)
      await this.send(
        link,
        'detached',
        `${str(child.lastName ?? '')} ${str(child.firstName ?? '')}`.trim(),
      );
    return { done: true, mode };
  }

  /** Ota-ona yashirgan (yoki administrator yashirgan) farzandni qaytarish. */
  async unhide(linkId: number, personId: number, userId: number) {
    const link = await this.linkOf(linkId);
    const key = str(link.phoneKey);
    await this.dataSource.query(
      'DELETE FROM parent_hidden_children WHERE phoneKey = ? AND personId = ?',
      [key, personId],
    );
    await this.audit(key, personId, 'UNHIDE', 'ADMIN', userId, null);
    return { done: true };
  }

  /**
   * Farzandni ota-onaga qo‘shish (ota yoki ona sifatida).
   * Band yozuv bo‘lsa jimgina almashtirilmaydi: `CONFLICT` va eski raqam qaytadi; `replace: true` bilan tasdiqlanadi.
   */
  async attach(
    linkId: number,
    body: {
      personId?: unknown;
      relation?: unknown;
      note?: unknown;
      replace?: unknown;
    },
    userId: number,
  ) {
    const link = await this.linkOf(linkId);
    const personId = Number(body.personId);
    if (!Number.isInteger(personId) || personId <= 0)
      throw new BadRequestException('O‘quvchi tanlanmagan');
    const [person]: Row[] = await this.dataSource.query(
      'SELECT id FROM persons WHERE id = ? AND deletedAt IS NULL',
      [personId],
    );
    if (!person) throw new NotFoundException('O‘quvchi topilmadi');
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : null;
    const relation = body.relation === 'MOTHER' ? 'MOTHER' : 'FATHER';
    const outcome = await this.face.attachChild(
      personId,
      relation,
      str(link.phoneKey),
      'ADMIN',
      userId,
      note,
      { replace: body.replace === true },
    );
    if (outcome === 'CONFLICT') {
      const [current]: Row[] = await this.dataSource.query(
        'SELECT phoneNumber FROM person_guardians WHERE personId = ? AND relation = ?',
        [personId, relation],
      );
      return {
        outcome,
        currentPhone: this.maskedPhone(
          str(current?.phoneNumber ?? '').slice(-9),
        ),
      };
    }
    if (outcome === 'OCCUPIED')
      throw new BadRequestException(
        'Bu o‘quvchi uchun ota-ona yozuvlari band. Avval maktab ma’lumotini tuzating.',
      );
    return { outcome };
  }

  /** Rasm orqali kelgan, administrator tasdig‘ini kutayotgan so‘rovlar. */
  async listRequests(status: unknown, pageRaw?: unknown) {
    const onlyPending = str(status ?? 'PENDING') !== 'ALL';
    const limit = 20;
    const page = Math.max(Number(pageRaw) || 1, 1);
    const where = onlyPending ? "WHERE r.status = 'PENDING'" : '';
    const rows: Row[] = await this.dataSource.query(
      `SELECT r.id, r.personId, r.relation, r.phoneKey, r.currentPhone, r.source, r.status, r.createdAt, r.decidedAt, r.decidedNote,
              CONCAT(p.lastName, ' ', p.firstName) AS student,
              (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), '')) FROM school_memberships m JOIN schools s ON s.id = m.schoolId
                 LEFT JOIN school_classes c ON c.id = m.classId
                WHERE m.personId = p.id AND m.type = 'STUDENT' ORDER BY m.startDate DESC LIMIT 1) AS place
         FROM parent_link_requests r LEFT JOIN persons p ON p.id = r.personId
         ${where} ORDER BY r.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    );
    const [{ total }]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM parent_link_requests r ${where}`,
    );
    return {
      data: rows.map((row) => ({
        id: Number(row.id),
        personId: Number(row.personId),
        student: str(row.student ?? '').trim(),
        place: row.place ? str(row.place) : null,
        relation: str(row.relation),
        phone: this.maskedPhone(str(row.phoneKey)),
        currentPhone: row.currentPhone ? str(row.currentPhone) : null,
        source: str(row.source),
        status: str(row.status),
        createdAt: row.createdAt,
        decidedAt: row.decidedAt ?? null,
        decidedNote: row.decidedNote ? str(row.decidedNote) : null,
      })),
      total: Number(total),
      page,
      limit,
      totalPages: Math.max(Math.ceil(Number(total) / limit), 1),
    };
  }

  /** Tasdiqlash: band yozuv almashtiriladi (eski raqam tarixda), ota-onaga xabar boradi. */
  async approveRequest(id: number, body: { note?: unknown }, userId: number) {
    const request = await this.pendingRequest(id);
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : null;
    const outcome = await this.face.attachChild(
      Number(request.personId),
      request.relation === 'MOTHER' ? 'MOTHER' : 'FATHER',
      str(request.phoneKey),
      request.source === 'FACE_PICK' ? 'FACE_PICK' : 'FACE',
      userId,
      note ? `Administrator tasdiqladi: ${note}` : 'Administrator tasdiqladi',
      { replace: true },
    );
    await this.dataSource.query(
      `UPDATE parent_link_requests SET status = 'APPROVED', decidedAt = NOW(3), decidedByUserId = ?, decidedNote = ? WHERE id = ?`,
      [userId, note, id],
    );
    if (request.chatId) {
      const [student]: Row[] = await this.dataSource.query(
        "SELECT CONCAT(lastName, ' ', firstName) AS name FROM persons WHERE id = ?",
        [Number(request.personId)],
      );
      await this.sendTo(
        str(request.chatId),
        str(request.language ?? 'uz'),
        'approved',
        str(student?.name ?? ''),
      );
    }
    return { outcome };
  }

  /** Rad etish: hech narsa o‘zgarmaydi, ota-onaga xabar boradi. */
  async rejectRequest(id: number, body: { note?: unknown }, userId: number) {
    const request = await this.pendingRequest(id);
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : null;
    await this.dataSource.query(
      `UPDATE parent_link_requests SET status = 'REJECTED', decidedAt = NOW(3), decidedByUserId = ?, decidedNote = ? WHERE id = ?`,
      [userId, note, id],
    );
    if (request.chatId) {
      const [student]: Row[] = await this.dataSource.query(
        "SELECT CONCAT(lastName, ' ', firstName) AS name FROM persons WHERE id = ?",
        [Number(request.personId)],
      );
      await this.sendTo(
        str(request.chatId),
        str(request.language ?? 'uz'),
        'rejected',
        str(student?.name ?? ''),
      );
    }
    return { done: true };
  }

  private async pendingRequest(id: number): Promise<Row> {
    const [request]: Row[] = await this.dataSource.query(
      `SELECT r.*, l.language FROM parent_link_requests r
         LEFT JOIN parent_telegram_links l ON l.telegramUserId = r.telegramUserId
        WHERE r.id = ? LIMIT 1`,
      [id],
    );
    if (!request) throw new NotFoundException('So‘rov topilmadi');
    if (request.status === 'EXPIRED')
      throw new BadRequestException(
        'So‘rov muddati tugagan (7 kun). Ota-ona qayta urinishi kerak.',
      );
    if (request.status !== 'PENDING')
      throw new BadRequestException('Bu so‘rov allaqachon ko‘rib chiqilgan');
    return request;
  }

  /** 7 kundan beri ko‘rib chiqilmagan so‘rovlarni muddati tugagan deb belgilaydi va ota-onaga xabar beradi. */
  async expireStaleRequests(days = 7): Promise<number> {
    const rows: Row[] = await this.dataSource.query(
      `SELECT r.id, r.chatId, l.language, CONCAT(p.lastName, ' ', p.firstName) AS student
         FROM parent_link_requests r
         LEFT JOIN parent_telegram_links l ON l.telegramUserId = r.telegramUserId
         LEFT JOIN persons p ON p.id = r.personId
        WHERE r.status = 'PENDING' AND r.createdAt < DATE_SUB(NOW(3), INTERVAL ? DAY)`,
      [days],
    );
    if (rows.length === 0) return 0;
    const ids = rows.map((row) => Number(row.id));
    await this.dataSource.query(
      `UPDATE parent_link_requests SET status = 'EXPIRED', decidedAt = NOW(3), decidedNote = 'Muddat tugadi'
        WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    for (const row of rows) {
      if (!row.chatId) continue;
      await this.sendTo(
        str(row.chatId),
        str(row.language ?? 'uz'),
        'expired',
        str(row.student ?? '').trim(),
      );
    }
    return ids.length;
  }

  private async sendTo(
    chatId: string,
    language: string,
    kind: 'approved' | 'rejected' | 'expired',
    name: string,
  ): Promise<void> {
    try {
      const lang: ParentLanguage = isParentLanguage(language) ? language : 'uz';
      const text = pick(lang)[kind].replace('{{name}}', escapeHtml(name));
      await this.telegram.sendMessage(chatId, text);
    } catch (error) {
      this.logger.warn(
        `Ota-onaga so‘rov natijasi: ${(error as Error).message}`,
      );
    }
  }

  /** Telegram hisobini ota-ona sifatida uzish (to‘lov va xabar tarixi saqlanadi; ota-ona raqamni qayta ulashadi). */
  async unlink(
    linkId: number,
    body: { note?: unknown; notify?: unknown },
    userId: number,
  ) {
    const link = await this.linkOf(linkId);
    const key = str(link.phoneKey);
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : null;
    await this.dataSource.query(
      'UPDATE parent_telegram_links SET phoneKey = NULL WHERE id = ?',
      [linkId],
    );
    await this.audit(key, 0, 'UNLINK', 'ADMIN', userId, note);
    if (body.notify === true) await this.send(link, 'unlinked');
    return { done: true };
  }
}
