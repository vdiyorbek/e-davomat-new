import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DataSource, type EntityManager } from 'typeorm';

import {
  BROADCAST_UPLOAD_DIR,
  validateAttachment,
  type BroadcastAttachment,
} from './parent-broadcast-attachment';

import {
  buttonMarkup,
  parseButton,
  type BroadcastButton,
} from './parent-broadcast-button';
import { layoutWithAttachment, messageExtra } from './parent-broadcast-deliver';
import {
  BROADCAST_TYPES,
  composeBroadcast,
  composeTestNote,
  isBroadcastType,
  type BroadcastTexts,
} from './parent-broadcast-texts';
import { ParentNotifyService } from './parent-notify.service';
import {
  LANGUAGE_NAMES,
  PARENT_LANGUAGES,
  isParentLanguage,
  type ParentLanguage,
} from './parent-texts';
import {
  TelegramApiService,
  TelegramError,
  telegramConfig,
} from './telegram-api.service';
import { notifyLanguage } from '../notifications/telegram-texts';
import { str } from './str';

type Row = Record<string, unknown>;

const MAX_TITLE = 120;
const MAX_BODY = 3000;

/** Rejalashtirish: aniq vaqt mintaqasi (Z yoki ±hh:mm) majburiy, server vaqt mintaqasiga bog‘liq emas. */
const SEND_AT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const MIN_LEAD_MS = 60_000;
const MAX_LEAD_MS = 90 * 24 * 3600_000;
const NO_RECIPIENTS =
  'Tanlangan guruhda Telegram’ga ulangan ota-ona yo‘q — yuboriladigan hech kim topilmadi';

export type BroadcastScope = 'ALL' | 'REGION' | 'DISTRICT' | 'SCHOOL' | 'CLASS';

export interface BroadcastAudience {
  scope: BroadcastScope;
  regionId?: number;
  districtId?: number;
  schoolId?: number;
  classId?: number;
}

function positiveInt(value: unknown, name: string): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1)
    throw new BadRequestException(`${name} noto‘g‘ri`);
  return n;
}

export function parseAudience(raw: unknown): BroadcastAudience {
  const input = (raw ?? {}) as Record<string, unknown>;
  switch (input.scope) {
    case 'ALL':
      return { scope: 'ALL' };
    case 'REGION':
      return {
        scope: 'REGION',
        regionId: positiveInt(input.regionId, 'Viloyat'),
      };
    case 'DISTRICT':
      return {
        scope: 'DISTRICT',
        districtId: positiveInt(input.districtId, 'Tuman'),
      };
    case 'SCHOOL':
      return {
        scope: 'SCHOOL',
        schoolId: positiveInt(input.schoolId, 'Maktab'),
      };
    case 'CLASS':
      return { scope: 'CLASS', classId: positiveInt(input.classId, 'Sinf') };
    default:
      throw new BadRequestException('Qabul qiluvchilar turi noto‘g‘ri');
  }
}

/** Faol o‘quvchilarning ota-ona telefonlari (maktab/tuman/viloyat/sinf bo‘yicha). */
export function audienceQuery(audience: BroadcastAudience): {
  from: string;
  params: unknown[];
} {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (audience.scope === 'REGION') {
    conditions.push('d.regionId = ?');
    params.push(audience.regionId);
  } else if (audience.scope === 'DISTRICT') {
    conditions.push('s.districtId = ?');
    params.push(audience.districtId);
  } else if (audience.scope === 'SCHOOL') {
    conditions.push('m.schoolId = ?');
    params.push(audience.schoolId);
  } else if (audience.scope === 'CLASS') {
    conditions.push('m.classId = ?');
    params.push(audience.classId);
  }
  const from = `FROM person_guardians g
      JOIN persons p ON p.id = g.personId AND p.deletedAt IS NULL
      JOIN school_memberships m ON m.personId = g.personId AND m.type = 'STUDENT'
           AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)) AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
      JOIN schools s ON s.id = m.schoolId
      JOIN districts d ON d.id = s.districtId
     WHERE g.phoneKey IS NOT NULL${conditions.map((c) => ` AND ${c}`).join('')}`;
  return { from, params };
}

/** Sukut bo‘yicha forward va nusxa olish taqiqlangan; faqat aniq «false» bo‘lsa ruxsat beriladi. */
export function parseProtect(value: unknown): boolean {
  return !(value === false || value === 'false');
}

export function cleanTexts(raw: unknown): BroadcastTexts {
  if (typeof raw !== 'object' || raw === null)
    throw new BadRequestException('Xabar matni berilmagan');
  const result: BroadcastTexts = {};
  for (const language of PARENT_LANGUAGES) {
    const entry = (raw as Record<string, unknown>)[language];
    if (typeof entry !== 'object' || entry === null) continue;
    const title = str((entry as Record<string, unknown>).title ?? '').trim();
    const body = str((entry as Record<string, unknown>).body ?? '').trim();
    if (!title && !body) continue;
    if (title.length > MAX_TITLE)
      throw new BadRequestException(
        `Sarlavha ${MAX_TITLE} belgidan oshmasligi kerak`,
      );
    if (body.length > MAX_BODY)
      throw new BadRequestException(
        `Matn ${MAX_BODY} belgidan oshmasligi kerak`,
      );
    if (!body)
      throw new BadRequestException(
        `${language}: matn bo‘sh bo‘lmasligi kerak`,
      );
    result[language] = { title: title || undefined, body };
  }
  if (!result.uz?.body || result.uz.body.length < 3)
    throw new BadRequestException(
      'O‘zbekcha matn majburiy (boshqa tilda matn bo‘lmasa shu yuboriladi)',
    );
  return result;
}

/** Sinov yuborilmaganda administratorga ko‘rsatiladigan sabab (Telegram javobi bilan). */
function testFailure(error: unknown): string {
  if (error instanceof TelegramError) {
    if (
      error.code === 403 ||
      (error.code === 400 &&
        /chat not found|user not found/i.test(error.message))
    )
      return `Telegram xabarni qabul qilmadi: bot bloklangan yoki chat topilmadi. Botda «Start» tugmasini bosing yoki Profilda Telegramni qayta ulang. (${error.message})`;
    return `Telegram xabarni qabul qilmadi: ${error.message}`;
  }
  return 'Telegram xabarni qabul qilmadi';
}

/** Bosh administrator: ota-onalarga e‘lon va boshqa xabarlar (Telegram orqali). */
@Injectable()
export class ParentBroadcastService {
  private readonly logger = new Logger(ParentBroadcastService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly parents: ParentNotifyService,
    private readonly telegram: TelegramApiService,
  ) {}

  async preview(rawAudience: unknown) {
    const audience = parseAudience(rawAudience);
    const { from, params } = audienceQuery(audience);
    const [counts]: Row[] = await this.dataSource.query(
      `SELECT COUNT(DISTINCT g.phoneKey) AS phones, COUNT(DISTINCT p.id) AS children,
              COUNT(DISTINCT s.id) AS schools ${from}`,
      params,
    );
    const [reach]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS reachable FROM parent_telegram_links l
        WHERE l.blockedAt IS NULL AND l.notifyNews = 1
          AND l.phoneKey IN (SELECT g.phoneKey ${from})`,
      params,
    );
    return {
      audience,
      schools: Number(counts?.schools ?? 0),
      children: Number(counts?.children ?? 0),
      phones: Number(counts?.phones ?? 0),
      reachable: Number(reach?.reachable ?? 0),
    };
  }

  /** Multipart so‘rovda texts/audience JSON matn bo‘lib keladi. */
  private parseField(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      throw new BadRequestException('So‘rov maydonlari noto‘g‘ri');
    }
  }

  async create(
    userId: number,
    rawBody: {
      type?: unknown;
      texts?: unknown;
      audience?: unknown;
      button?: unknown;
      protectContent?: unknown;
      sendAt?: unknown;
    },
    file?: { buffer: Buffer; originalname: string },
  ) {
    const body = {
      type: rawBody.type,
      texts: this.parseField(rawBody.texts),
      audience: this.parseField(rawBody.audience),
    };
    if (!isBroadcastType(body.type))
      throw new BadRequestException(
        `Xabar turi noto‘g‘ri (${BROADCAST_TYPES.join(', ')})`,
      );
    const type = body.type;
    const texts = cleanTexts(body.texts);
    const audience = parseAudience(body.audience);
    const button = parseButton(rawBody.button);
    const protectContent = parseProtect(rawBody.protectContent);
    const urgent = type === 'URGENT';
    const scheduledAt = this.parseSendAt(rawBody.sendAt, urgent);
    if (scheduledAt && (await this.preview(audience)).reachable === 0)
      throw new BadRequestException(NO_RECIPIENTS);

    let attachment: BroadcastAttachment | null = null;
    let attachmentPath: string | null = null;
    if (file) {
      const detected = validateAttachment(file.buffer);
      const dir = join(process.cwd(), ...BROADCAST_UPLOAD_DIR);
      await mkdir(dir, { recursive: true });
      const stored = `${randomUUID()}.${detected.ext}`;
      attachmentPath = join(dir, stored);
      await writeFile(attachmentPath, file.buffer, { flag: 'wx', mode: 0o600 });
      attachment = {
        kind: detected.kind,
        file: stored,
        name:
          file.originalname.split(/[\\/]/).pop()?.slice(0, 120) ||
          `file.${detected.ext}`,
        mime: detected.mime,
        size: file.buffer.length,
      };
    }

    let id: number;
    try {
      id = await this.insertBroadcast({
        userId,
        type,
        texts,
        audience,
        attachment,
        button,
        protectContent,
        urgent,
        scheduledAt,
      });
    } catch (error) {
      if (attachmentPath) await unlink(attachmentPath).catch(() => undefined);
      throw error;
    }
    return (await this.list(1, id))[0];
  }

  /**
   * Rejalashtirilgan yuborish vaqti (UTC `Date`) yoki `null` — darhol yuborish. Oddiy xabarlar tungi
   * tinchlik vaqtiga (21:00–07:00, Toshkent) tushsa, ertalab 07:00 ga suriladi; shoshilinchlari aynan shu vaqtda ketadi.
   */
  private parseSendAt(raw: unknown, urgent: boolean): Date | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const value = typeof raw === 'string' ? raw.trim() : '';
    const at = SEND_AT_PATTERN.test(value) ? new Date(value) : null;
    if (!at || Number.isNaN(at.getTime()))
      throw new BadRequestException('Yuborish vaqti noto‘g‘ri');
    const lead = at.getTime() - Date.now();
    if (lead < MIN_LEAD_MS)
      throw new BadRequestException(
        'Yuborish vaqti hozirdan kamida 1 daqiqa keyin bo‘lishi kerak',
      );
    if (lead > MAX_LEAD_MS)
      throw new BadRequestException(
        'Yuborish vaqti 90 kundan ortiq kelajakda bo‘lishi mumkin emas',
      );
    return urgent ? at : this.parents.sendAfter(at);
  }

  /** Administratorning faol hisobiga ulangan Telegram (sinov shunga ketadi) yoki `undefined`. */
  private async findTestLink(userId: number): Promise<Row | undefined> {
    const [link]: Row[] = await this.dataSource.query(
      `SELECT l.telegramUserId, l.telegramUsername, l.language
         FROM user_telegram_links l JOIN users u ON u.id = l.userId
        WHERE l.userId = ? AND u.isActive = 1`,
      [userId],
    );
    return link;
  }

  /**
   * Sinov paneli uchun: bot sozlanganmi va administratorning Telegrami ulanganmi. `sendTest` aynan shu hisobni
   * tanlaydi, shuning uchun panel va yuborish bir-biriga zid bo‘lmaydi. Profil sahifasining `GET /telegram-link`
   * so‘rovi daqiqasiga 5 ta bilan cheklangan (bir tarmoqdagi bir nechta foydalanuvchi uni tez to‘ldiradi),
   * bu yo‘lda esa shunday cheklov yo‘q.
   */
  async testTarget(userId: number) {
    const link = await this.findTestLink(userId);
    return {
      botConfigured: this.telegram.configured,
      linked: Boolean(link),
      username: link?.telegramUsername ? str(link.telegramUsername) : null,
    };
  }

  /**
   * «O‘zimga sinov»: xabar ota-onalarga hech narsa yaratmasdan (navbat, jurnal va hisobotlarga tegmaydi),
   * administratorning o‘z ulangan Telegram hisobiga yuboriladi. Matn, tugma, fayl va forward taqiqi
   * ota-onaga boradigan xabar bilan bir xil yig‘iladi; til — administrator tanlagan til.
   */
  async sendTest(
    userId: number,
    rawBody: {
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
      language?: unknown;
    },
    file?: { buffer: Buffer; originalname: string },
  ) {
    if (!isBroadcastType(rawBody.type))
      throw new BadRequestException(
        `Xabar turi noto‘g‘ri (${BROADCAST_TYPES.join(', ')})`,
      );
    const type = rawBody.type;
    const texts = cleanTexts(this.parseField(rawBody.texts));
    const button = parseButton(rawBody.button);
    const protectContent = parseProtect(rawBody.protectContent);
    const language: ParentLanguage = isParentLanguage(rawBody.language)
      ? rawBody.language
      : 'uz';
    const detected = file ? validateAttachment(file.buffer) : null;

    if (!this.telegram.configured)
      throw new BadRequestException(
        'Telegram bot hali sozlanmagan. Avval «Telegram bot» bo‘limida tokenni kiriting.',
      );
    const link = await this.findTestLink(userId);
    if (!link)
      throw new BadRequestException({
        message:
          'Sinov uchun Telegram hisobingiz ulangan bo‘lishi kerak: Profil sahifasida «Telegram orqali kirish» bo‘limidan ulang.',
        code: 'TELEGRAM_NOT_LINKED',
      });
    const chatId = str(link.telegramUserId);

    const text = composeBroadcast(language, type, texts);
    const markup = buttonMarkup(
      button,
      language,
      `${telegramConfig().publicUrl}/parent`,
    );
    try {
      if (file && detected) {
        const layout = layoutWithAttachment(text, markup, protectContent, {
          name:
            file.originalname.split(/[\\/]/).pop()?.slice(0, 120) ||
            `file.${detected.ext}`,
          mime: detected.mime,
        });
        await this.telegram.sendMedia(
          chatId,
          detected.kind,
          file.buffer,
          layout.media,
        );
        if (layout.followUp)
          await this.telegram.sendMessage(
            chatId,
            layout.followUp.text,
            layout.followUp.extra,
          );
      } else {
        await this.telegram.sendMessage(
          chatId,
          text,
          messageExtra(markup, protectContent),
        );
      }
    } catch (error) {
      throw new BadRequestException(testFailure(error));
    }
    // Izoh sinov ekanini va tilini aytadi; yuborilmasa ham sinov o‘tgan hisoblanadi.
    const fallback = language !== 'uz' && !texts[language]?.body?.trim();
    await this.telegram
      .sendMessage(
        chatId,
        composeTestNote(
          notifyLanguage(str(link.language ?? 'uz')),
          LANGUAGE_NAMES[language],
          fallback,
        ),
      )
      .catch(() => undefined);
    return {
      ok: true,
      language,
      fallback,
      username: link.telegramUsername ? str(link.telegramUsername) : null,
    };
  }

  /**
   * E’lonni yozadi. Darhol yuborishda qabul qiluvchilar shu zahoti navbatga qo‘yiladi; rejalashtirilganda
   * faqat e’lonning o‘zi saqlanadi, qabul qiluvchilarni vaqti kelganda `releaseDue` aniqlaydi
   * (shu orada ulangan yoki botni to‘xtatgan ota-onalar hisobga olinadi).
   */
  private async insertBroadcast(input: {
    userId: number;
    type: string;
    texts: BroadcastTexts;
    audience: BroadcastAudience;
    attachment: BroadcastAttachment | null;
    button: BroadcastButton | null;
    protectContent: boolean;
    urgent: boolean;
    scheduledAt: Date | null;
  }): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const result = await manager.query<{ insertId: number }>(
        `INSERT INTO parent_broadcasts (type, texts, audience, attachment, button, protectContent, urgent, createdByUserId, scheduledAt, queuedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${input.scheduledAt ? 'NULL' : 'UTC_TIMESTAMP(3)'})`,
        [
          input.type,
          JSON.stringify(input.texts),
          JSON.stringify(input.audience),
          input.attachment ? JSON.stringify(input.attachment) : null,
          input.button ? JSON.stringify(input.button) : null,
          input.protectContent ? 1 : 0,
          input.urgent ? 1 : 0,
          input.userId,
          input.scheduledAt,
        ],
      );
      const broadcastId = Number(result.insertId);
      if (input.scheduledAt) return broadcastId;
      const queued = await this.queueRecipients(
        manager,
        broadcastId,
        input.audience,
        this.immediateSendAfter(input.urgent),
      );
      if (queued === 0) throw new BadRequestException(NO_RECIPIENTS);
      return broadcastId;
    });
  }

  /** Shoshilinch xabar darhol; qolganlari tungi (21:00–07:00) tinchlik vaqtini hisobga oladi. */
  private immediateSendAfter(urgent: boolean): Date {
    return urgent ? new Date() : this.parents.sendAfter();
  }

  /** Tanlangan guruhdagi (ulangan va e’lonlarni o‘chirmagan) ota-onalarga xabarni navbatga qo‘yadi; qo‘shilgan qatorlar soni. */
  private async queueRecipients(
    manager: EntityManager,
    broadcastId: number,
    audience: BroadcastAudience,
    sendAfter: Date,
  ): Promise<number> {
    const { from, params } = audienceQuery(audience);
    const queued = await manager.query<{ affectedRows: number }>(
      `INSERT IGNORE INTO parent_messages (linkId, kind, personId, dedupeKey, payload, sendAfter)
       SELECT l.id, 'BROADCAST', 0, ?, ?, ?
         FROM parent_telegram_links l
        WHERE l.blockedAt IS NULL AND l.notifyNews = 1
          AND l.phoneKey IN (SELECT g.phoneKey ${from})`,
      [
        `bc:${broadcastId}`,
        JSON.stringify({ broadcastId }),
        sendAfter,
        ...params,
      ],
    );
    return Number(queued.affectedRows ?? 0);
  }

  /**
   * Vaqti kelgan rejalashtirilgan e’lonlarni navbatga qo‘yadi (fon vazifasi chaqiradi). Qabul qiluvchilar
   * aynan shu paytda aniqlanadi. Bir e’lonni faqat bitta jarayon oladi; bekor qilinganlari o‘tkazib yuboriladi.
   */
  async releaseDue(): Promise<number> {
    const due: Row[] = await this.dataSource.query(
      `SELECT id FROM parent_broadcasts
        WHERE queuedAt IS NULL AND scheduledAt IS NOT NULL AND canceledAt IS NULL
          AND scheduledAt <= UTC_TIMESTAMP(3)
        ORDER BY scheduledAt ASC, id ASC LIMIT 5`,
    );
    let released = 0;
    for (const row of due) {
      try {
        if (await this.release(Number(row.id))) released += 1;
      } catch (error) {
        this.logger.error(
          `Rejalashtirilgan e’lon #${Number(row.id)} navbatga qo‘yilmadi: ${(error as Error).message}`,
        );
      }
    }
    return released;
  }

  private release(id: number): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      // Olish va navbatga qo‘yish bitta tranzaksiyada: yiqilsa, e’lon qayta uriniladi (yarim yo‘lda qolmaydi).
      const claim = await manager.query<{ affectedRows: number }>(
        `UPDATE parent_broadcasts SET queuedAt = UTC_TIMESTAMP(3)
          WHERE id = ? AND queuedAt IS NULL AND scheduledAt IS NOT NULL AND canceledAt IS NULL`,
        [id],
      );
      if (Number(claim.affectedRows ?? 0) === 0) return false;
      const [row]: Row[] = await manager.query(
        'SELECT audience, urgent FROM parent_broadcasts WHERE id = ?',
        [id],
      );
      const audience = parseAudience(
        typeof row?.audience === 'string'
          ? (JSON.parse(row.audience) as unknown)
          : row?.audience,
      );
      const queued = await this.queueRecipients(
        manager,
        id,
        audience,
        this.immediateSendAfter(Number(row?.urgent) === 1),
      );
      this.logger.log(
        `Rejalashtirilgan e’lon #${id} navbatga qo‘yildi: ${queued} ta ota-ona`,
      );
      return true;
    });
  }

  async cancel(id: number) {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT id FROM parent_broadcasts WHERE id = ?',
      [id],
    );
    if (!row) throw new NotFoundException('Xabar topilmadi');
    await this.dataSource.query(
      'UPDATE parent_broadcasts SET canceledAt = COALESCE(canceledAt, UTC_TIMESTAMP(3)) WHERE id = ?',
      [id],
    );
    await this.dataSource.query(
      "UPDATE parent_messages SET status = 'SKIPPED', error = 'bekor qilindi' WHERE dedupeKey = ? AND status = 'PENDING'",
      [`bc:${id}`],
    );
    return (await this.list(1, id))[0];
  }

  private async audienceName(audience: BroadcastAudience): Promise<string> {
    const lookup = async (sql: string, id: number | undefined) => {
      const [row]: Row[] = await this.dataSource.query(sql, [id]);
      return row ? str(row.name ?? '') : '';
    };
    switch (audience.scope) {
      case 'REGION':
        return lookup(
          'SELECT name FROM regions WHERE id = ?',
          audience.regionId,
        );
      case 'DISTRICT':
        return lookup(
          'SELECT name FROM districts WHERE id = ?',
          audience.districtId,
        );
      case 'SCHOOL':
        return lookup(
          'SELECT name FROM schools WHERE id = ?',
          audience.schoolId,
        );
      case 'CLASS':
        return lookup(
          `SELECT CONCAT(s.name, ' · ', c.name) AS name FROM school_classes c
             JOIN schools s ON s.id = c.schoolId WHERE c.id = ?`,
          audience.classId,
        );
      default:
        return '';
    }
  }

  /**
   * Oxirgi xabarlar va ularning holati (yuborildi/kutmoqda/xato). `onlyScheduled` — faqat hali yuborilmagan
   * rejalashtirilganlar (yuborish vaqti bo‘yicha, eng yaqini birinchi).
   */
  async list(limit = 20, onlyId?: number, onlyScheduled = false) {
    const where = onlyId
      ? 'WHERE id = ?'
      : onlyScheduled
        ? 'WHERE queuedAt IS NULL AND scheduledAt IS NOT NULL AND canceledAt IS NULL'
        : '';
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, type, texts, audience, attachment, button, protectContent, urgent, canceledAt, createdAt, scheduledAt, queuedAt
         FROM parent_broadcasts ${where}
        ORDER BY ${onlyScheduled && !onlyId ? 'scheduledAt ASC, id ASC' : 'id DESC'} LIMIT ${Math.min(Math.max(limit, 1), 50)}`,
      onlyId ? [onlyId] : [],
    );
    if (rows.length === 0) return [];
    const keys = rows.map((row) => `bc:${Number(row.id)}`);
    const counts: Row[] = await this.dataSource.query(
      `SELECT dedupeKey, status, COUNT(*) AS n FROM parent_messages
        WHERE dedupeKey IN (?) GROUP BY dedupeKey, status`,
      [keys],
    );
    const byKey = new Map<string, Record<string, number>>();
    for (const row of counts) {
      const key = str(row.dedupeKey);
      byKey.set(key, { ...byKey.get(key), [str(row.status)]: Number(row.n) });
    }
    const json = <T>(value: unknown): T =>
      (typeof value === 'string' ? JSON.parse(value) : value) as T;
    const result: Record<string, unknown>[] = [];
    for (const row of rows) {
      const id = Number(row.id);
      const stat = byKey.get(`bc:${id}`) ?? {};
      const texts = json<BroadcastTexts>(row.texts);
      const audience = json<BroadcastAudience>(row.audience);
      const pending = stat.PENDING ?? 0;
      const attachment = row.attachment
        ? json<BroadcastAttachment>(row.attachment)
        : null;
      result.push({
        attachment: attachment && {
          kind: attachment.kind,
          name: attachment.name,
          size: attachment.size,
        },
        id,
        type: str(row.type),
        button: row.button ? json<BroadcastButton>(row.button) : null,
        protectContent: Number(row.protectContent) === 1,
        title: texts.uz?.title ?? null,
        preview: (texts.uz?.body ?? '').slice(0, 160),
        languages: Object.keys(texts),
        audience,
        audienceName: await this.audienceName(audience),
        urgent: Number(row.urgent) === 1,
        createdAt: row.createdAt,
        canceledAt: row.canceledAt,
        scheduledAt: row.scheduledAt ?? null,
        total: Object.values(stat).reduce((sum, n) => sum + n, 0),
        sent: stat.SENT ?? 0,
        pending,
        failed: stat.FAILED ?? 0,
        skipped: stat.SKIPPED ?? 0,
        status: row.canceledAt
          ? 'CANCELED'
          : row.scheduledAt && !row.queuedAt
            ? 'SCHEDULED'
            : pending > 0
              ? 'SENDING'
              : 'DONE',
      });
    }
    return result;
  }
}
