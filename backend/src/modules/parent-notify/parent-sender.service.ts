import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../system-settings/settings.service';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { PersonPhotosService } from '../persons/person-photos.service';

import {
  TelegramApiService,
  TelegramError,
  telegramConfig,
} from './telegram-api.service';
import { INTERNAL_USER } from './internal-user';
import { fill, isParentLanguage, niceName, TEXTS } from './parent-texts';
import { composeBroadcast } from './parent-broadcast-texts';
import { buttonMarkup, type BroadcastButton } from './parent-broadcast-button';
import { ParentBillingService } from './parent-billing.service';
import type { BroadcastTexts } from './parent-broadcast-texts';
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { readUploadFile } from '../../common/storage/upload-paths';
import type { BroadcastAttachment } from './parent-broadcast-attachment';
import type { ParentLanguage } from './parent-texts';
import { tashkentParts } from './parent-notify.service';
import { str } from './str';

type Row = Record<string, unknown>;

const BATCH = 200;
const PAUSE_MS = 40; // ~25 xabar/soniya (Telegram chegarasidan past)
const MAX_ATTEMPTS = 5;
/** Turniket rasmi hali yuklanmagan bo‘lsa, xabar shuncha vaqtgacha kutadi (keyin o‘quvchi rasmi bilan ketadi). */
const EVENT_PHOTO_WAIT_MS = 3 * 60_000;
const CAPTION_LIMIT = 1024; // Telegram: rasm/video izohi ko‘pi bilan 1024 belgi

interface LoadedBroadcast {
  type: string;
  texts: BroadcastTexts;
  canceled: boolean;
  attachment: BroadcastAttachment | null;
  button: BroadcastButton | null;
  protect: boolean;
}

function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** Navbatdagi xabarlarni Telegramga yuboradi. */
@Injectable()
export class ParentSenderService {
  private readonly logger = new Logger(ParentSenderService.name);
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly photos: PersonPhotosService,
    private readonly billing: ParentBillingService,
    private readonly settings: SettingsService,
  ) {}

  /** Bir vaqtda nechta chatga yuboriladi (Tizim sozlamalari → Telegram). */
  private concurrency(): number {
    const value = this.settings.getInt('parentSendConcurrency');
    return Math.min(20, Math.max(1, Number.isFinite(value) ? value : 8));
  }

  /** Jurnal uchun: yuborilmagan xabar qanday matn bilan ketishini ko‘rsatadi. */
  previewText(
    kind: string,
    language: string,
    payload: Record<string, unknown>,
  ): string {
    return this.compose(
      kind,
      isParentLanguage(language) ? language : 'uz',
      payload,
    );
  }

  private compose(
    kind: string,
    language: ParentLanguage,
    payload: Record<string, unknown>,
  ): string {
    const t = TEXTS[language];
    const name = niceName(str(payload.name ?? ''));
    switch (kind) {
      case 'ARRIVED':
        // «Kechikdi» matni yuborilmaydi: ota-onaga faqat kelgan vaqti aytiladi.
        return fill(t.arrived, { name, time: str(payload.time ?? '') });
      case 'LEFT':
        // «Erta chiqdi» matni yuborilmaydi: ota-onaga faqat chiqqan vaqti aytiladi.
        return fill(t.left, { name, time: str(payload.time ?? '') });
      case 'ABSENT':
        return fill(t.absentMsg, { name, start: str(payload.start ?? '') });
      default: {
        const approved = Number(payload.approved) === 1;
        const reason =
          !approved &&
          typeof payload.reason === 'string' &&
          payload.reason !== ''
            ? fill(t.reason, { text: payload.reason })
            : '';
        return fill(
          approved ? t.excuseApproved : t.excuseRejected,
          {
            name,
            from: formatDay(str(payload.from ?? '')),
            to: formatDay(str(payload.to ?? '')),
            reason,
          },
          ['reason'],
        );
      }
    }
  }

  /** Farzand rasmi bo‘lsa — baytlari, yo‘q bo‘lsa yoki o‘qib bo‘lmasa null. */
  /**
   * Xabar bilan yuboriladigan rasm: avval turniket olgan shu hodisaning rasmi (maktabda «Terminal rasmi» yoqilgan
   * bo‘lsa), bo‘lmasa o‘quvchining profil rasmi. `prefer` — jurnalda aynan qaysi rasm yuborilganini qayta ko‘rsatish uchun.
   * `wait` — turniket rasmi hali yuklanmagan: xabarni birozdan keyin qayta urinish kerak.
   */
  async resolvePhoto(
    kind: string,
    payload: Record<string, unknown>,
    personId: number,
    createdAt: Date,
    prefer: 'AUTO' | 'EVENT' | 'PROFILE' = 'AUTO',
  ): Promise<{
    photo: Buffer | null;
    source: 'EVENT' | 'PROFILE' | null;
    note: string | null;
    wait: boolean;
  }> {
    const eventId = /^\d{1,20}$/.test(str(payload.eventId ?? ''))
      ? str(payload.eventId)
      : null;
    let note: string | null = null;
    if (
      prefer !== 'PROFILE' &&
      eventId &&
      (kind === 'ARRIVED' || kind === 'LEFT')
    ) {
      const [event]: Row[] = await this.dataSource.query(
        `SELECT e.photoPath, e.photoStatus, COALESCE(ps.showEventPhotos, 0) AS showPhotos
           FROM attendance_events e
           LEFT JOIN parent_notification_schools ps ON ps.schoolId = e.schoolId
          WHERE e.id = ?`,
        [eventId],
      );
      if (event && (prefer === 'EVENT' || Number(event.showPhotos) === 1)) {
        if (event.photoStatus === 'DOWNLOADED' && event.photoPath) {
          const root = resolve(process.cwd(), 'uploads', 'attendance');
          const file = resolve(process.cwd(), str(event.photoPath));
          const rel = relative(root, file);
          if (
            rel !== '' &&
            rel !== '..' &&
            !rel.startsWith(`..${sep}`) &&
            !isAbsolute(rel)
          ) {
            try {
              return {
                photo: await readFile(file),
                source: 'EVENT',
                note: null,
                wait: false,
              };
            } catch {
              note = 'Turniket rasmi fayli serverda topilmadi';
            }
          }
        } else if (
          event.photoStatus === 'PENDING' &&
          prefer === 'AUTO' &&
          Date.now() - new Date(createdAt).getTime() < EVENT_PHOTO_WAIT_MS
        ) {
          return { photo: null, source: null, note: null, wait: true };
        } else {
          note = 'Turniket rasmi mavjud emas';
        }
      }
      if (prefer === 'EVENT')
        return { photo: null, source: null, note, wait: false };
    }
    if (kind !== 'ARRIVED' && kind !== 'LEFT' && kind !== 'ABSENT') {
      return { photo: null, source: null, note: null, wait: false };
    }
    const profile = await this.photoWithReason(personId);
    const profileNote = profile.note;
    return {
      photo: profile.photo,
      source: profile.photo ? 'PROFILE' : null,
      note:
        profileNote ??
        (profile.photo && note
          ? `${note}; o‘quvchining profil rasmi yuborildi`
          : null),
      wait: false,
    };
  }

  /** Rasm va (rasm bor-u, o‘qib bo‘lmasa) sababi: jurnalda «nega rasmsiz ketdi» ko‘rinishi uchun. */
  private async photoWithReason(
    personId: number,
  ): Promise<{ photo: Buffer | null; note: string | null }> {
    try {
      return {
        photo: await this.photos.read(personId, INTERNAL_USER),
        note: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // O‘quvchida rasm umuman yo‘q bo‘lsa — bu muammo emas, izoh yozilmaydi.
      const note = /mavjud emas/i.test(message)
        ? null
        : `Rasm yuborilmadi: ${message}`.slice(0, 190);
      return { photo: null, note };
    }
  }

  private async photoOf(personId: number): Promise<Buffer | null> {
    try {
      return await this.photos.read(personId, INTERNAL_USER);
    } catch {
      return null;
    }
  }

  /** Shu partiyadagi ommaviy xabarlarning matni (bir marta o‘qiladi). */
  private async loadBroadcasts(
    rows: Row[],
  ): Promise<Map<number, LoadedBroadcast>> {
    const ids = new Set<number>();
    for (const row of rows) {
      if (str(row.kind) !== 'BROADCAST') continue;
      const payload =
        typeof row.payload === 'string'
          ? (JSON.parse(row.payload) as Record<string, unknown>)
          : ((row.payload as Record<string, unknown> | null) ?? {});
      ids.add(Number(payload.broadcastId));
    }
    const result = new Map<number, LoadedBroadcast>();
    if (ids.size === 0) return result;
    const found: Row[] = await this.dataSource.query(
      'SELECT id, type, texts, attachment, button, protectContent, canceledAt FROM parent_broadcasts WHERE id IN (?)',
      [[...ids]],
    );
    for (const item of found) {
      result.set(Number(item.id), {
        type: str(item.type),
        texts: (typeof item.texts === 'string'
          ? JSON.parse(item.texts)
          : item.texts) as BroadcastTexts,
        canceled: item.canceledAt !== null,
        protect: Number(item.protectContent) === 1,
        button: item.button
          ? ((typeof item.button === 'string'
              ? JSON.parse(item.button)
              : item.button) as BroadcastButton)
          : null,
        attachment: item.attachment
          ? ((typeof item.attachment === 'string'
              ? JSON.parse(item.attachment)
              : item.attachment) as BroadcastAttachment)
          : null,
      });
    }
    return result;
  }

  /**
   * Biriktirma bilan yuborish. Fayl Telegramga faqat bir marta yuklanadi, so‘ng file_id saqlanadi
   * (minglab ota-onaga qayta yuklanmaydi). Izoh 1024 belgidan oshsa — avval fayl, keyin matn.
   */
  private async sendWithAttachment(
    chatId: string,
    broadcastId: number,
    attachment: BroadcastAttachment,
    text: string,
    markup: Record<string, unknown> | undefined,
    protect: boolean,
  ): Promise<void> {
    const inCaption = text.length <= CAPTION_LIMIT;
    const options = {
      caption: inCaption ? text : undefined,
      filename: attachment.name,
      mime: attachment.mime,
      replyMarkup: inCaption ? markup : undefined,
      protectContent: protect,
    };
    const upload = async (): Promise<string | null> => {
      const bytes = await readUploadFile('broadcasts', attachment.file);
      return this.telegram.sendMedia(chatId, attachment.kind, bytes, options);
    };
    // Fayl bilan bog‘liq 400 xatosi ota-onani «bloklangan» qilmasin: oddiy qayta urinish xatosiga aylantiriladi.
    const fileProblem = (error: unknown): TelegramError | null =>
      error instanceof TelegramError &&
      error.code === 400 &&
      !/chat|user|bot/i.test(error.message)
        ? new TelegramError(`fayl: ${error.message}`, null)
        : null;
    let fileId = attachment.fileId ?? null;
    try {
      if (fileId) {
        try {
          await this.telegram.sendMedia(
            chatId,
            attachment.kind,
            fileId,
            options,
          );
        } catch (error) {
          if (!fileProblem(error)) throw error;
          fileId = null; // saqlangan id eskirgan — qayta yuklaymiz
          attachment.fileId = undefined;
          await this.dataSource.query(
            "UPDATE parent_broadcasts SET attachment = JSON_REMOVE(attachment, '$.fileId') WHERE id = ?",
            [broadcastId],
          );
        }
      }
      if (!fileId && !attachment.fileId) {
        const newId = await upload();
        if (newId) {
          attachment.fileId = newId;
          await this.dataSource.query(
            "UPDATE parent_broadcasts SET attachment = JSON_SET(attachment, '$.fileId', ?) WHERE id = ?",
            [newId, broadcastId],
          );
        }
      }
    } catch (error) {
      throw fileProblem(error) ?? error;
    }
    if (!inCaption)
      await this.telegram.sendMessage(chatId, text, {
        ...(markup ? { reply_markup: markup } : {}),
        ...(protect ? { protect_content: true } : {}),
      });
  }

  @Cron('*/5 * * * * *', { timeZone: 'Asia/Tashkent' })
  async tick(): Promise<void> {
    if (this.running || !this.telegram.configured) return;
    this.running = true;
    try {
      const select = `SELECT m.id, m.kind, m.personId, m.payload, m.attempts, m.createdAt, l.id AS linkId, l.chatId, l.language
           FROM parent_messages m JOIN parent_telegram_links l ON l.id = m.linkId
          WHERE m.status = 'PENDING' AND m.sendAfter <= UTC_TIMESTAMP(3)`;
      // Davomat xabarlari (keldi/ketdi/kelmadi) hamisha birinchi: ommaviy e‘lon ularni kutdirmaydi.
      const rows: Row[] = await this.dataSource.query(
        `${select} AND m.kind <> 'BROADCAST' ORDER BY m.id ASC LIMIT ${BATCH}`,
      );
      if (rows.length < BATCH) {
        const broadcastRows: Row[] = await this.dataSource.query(
          `${select} AND m.kind = 'BROADCAST' ORDER BY m.id ASC LIMIT ${BATCH - rows.length}`,
        );
        rows.push(...broadcastRows);
      }
      const broadcasts = await this.loadBroadcasts(rows);
      let stop = false;
      const handle = async (row: Row): Promise<void> => {
        if (stop) return;
        const id = Number(row.id);
        const payload =
          typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : ((row.payload as Record<string, unknown> | null) ?? {});
        const language = isParentLanguage(row.language) ? row.language : 'uz';
        try {
          const kind = str(row.kind);
          if (kind === 'LEFT' && typeof payload.exitAt === 'string') {
            // «Ketdi» «keldi»dan oldin bormasligi kerak: hodisalar kech kelsa, «keldi» yaratilguncha kutiladi (ko‘pi bilan 30 daqiqa).
            const day = tashkentParts(new Date(payload.exitAt)).date;
            const [arrived]: Row[] = await this.dataSource.query(
              "SELECT 1 AS ok FROM parent_messages WHERE personId = ? AND kind = 'ARRIVED' AND dedupeKey = ? LIMIT 1",
              [Number(row.personId), `arr:${Number(row.personId)}:${day}`],
            );
            const [hasIn]: Row[] = arrived
              ? []
              : await this.dataSource.query(
                  "SELECT 1 AS ok FROM attendance_events WHERE schoolId = ? AND pnfl = ? AND direction = 'IN' AND eventAt >= ? AND eventAt < ? LIMIT 1",
                  [
                    Number(payload.schoolId),
                    str(payload.pnfl),
                    new Date(`${day}T00:00:00+05:00`),
                    new Date(payload.exitAt),
                  ],
                );
            const waited =
              Date.now() - new Date(row.createdAt as string).getTime();
            if (!arrived && hasIn && waited < 30 * 60_000) return;
          }
          if (kind === 'LEFT' && typeof payload.exitAt === 'string') {
            // Chiqqandan keyin yangi hodisa bo‘lsa (qaytib kirdi yoki yana chiqdi) — bu xabar eskirgan.
            const [later]: Row[] = await this.dataSource.query(
              'SELECT 1 AS ok FROM attendance_events WHERE schoolId = ? AND pnfl = ? AND eventAt > ? LIMIT 1',
              [
                Number(payload.schoolId),
                str(payload.pnfl),
                new Date(payload.exitAt),
              ],
            );
            if (later) {
              await this.dataSource.query(
                "UPDATE parent_messages SET status = 'SKIPPED', error = 'keyin yangi hodisa (qaytib kirdi)' WHERE id = ?",
                [id],
              );
              return;
            }
          }
          if (kind === 'LEFT' && typeof payload.exitAt === 'string') {
            // Takroriy «ketdi»: shu o‘quvchi uchun xuddi shu yoki undan keyingi chiqish allaqachon yuborilgan
            // (yoki keyingi qatori yuboriladi) — faqat oxirgi chiqish ota-onaga boradi.
            const [duplicate]: Row[] = await this.dataSource.query(
              `SELECT 1 AS ok FROM parent_messages
                WHERE linkId = ? AND personId = ? AND kind = 'LEFT' AND id <> ?
                  AND createdAt > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY)
                  AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.final')), '1') = ?
                  AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.exitAt')) >= ?
                  AND (status = 'SENT' OR (status = 'PENDING' AND id > ?))
                LIMIT 1`,
              [
                Number(row.linkId),
                Number(row.personId),
                id,
                payload.final === 0 ? '0' : '1',
                payload.exitAt,
                id,
              ],
            );
            if (duplicate) {
              await this.dataSource.query(
                "UPDATE parent_messages SET status = 'SKIPPED', error = 'takroriy chiqish (oxirgisi yuboriladi)' WHERE id = ?",
                [id],
              );
              return;
            }
          }
          if (kind === 'BROADCAST') {
            const broadcast = broadcasts.get(Number(payload.broadcastId));
            if (!broadcast || broadcast.canceled) {
              await this.dataSource.query(
                "UPDATE parent_messages SET status = 'SKIPPED', error = 'bekor qilindi' WHERE id = ?",
                [id],
              );
              return;
            }
            const text = composeBroadcast(
              language,
              broadcast.type,
              broadcast.texts,
            );
            const markup = buttonMarkup(
              broadcast.button,
              language,
              `${telegramConfig().publicUrl}/parent`,
            );
            if (broadcast.attachment)
              await this.sendWithAttachment(
                str(row.chatId),
                Number(payload.broadcastId),
                broadcast.attachment,
                text,
                markup,
                broadcast.protect,
              );
            else
              await this.telegram.sendMessage(str(row.chatId), text, {
                ...(markup ? { reply_markup: markup } : {}),
                ...(broadcast.protect ? { protect_content: true } : {}),
              });
            await this.dataSource.query(
              "UPDATE parent_messages SET status = 'SENT', sentAt = UTC_TIMESTAMP(3), attempts = attempts + 1, error = NULL, sentText = ?, withPhoto = ? WHERE id = ?",
              [text.slice(0, 4000), broadcast.attachment ? 1 : 0, id],
            );
            await new Promise<void>((resolve) => setTimeout(resolve, PAUSE_MS));
            return;
          }
          const billable = this.billing.isBillable(kind);
          // Bepul limit tugagan va obunasi yo‘q ota-onaga keldi/chiqdi/kelmadi yuborilmaydi.
          if (billable && !(await this.billing.allow(Number(row.linkId)))) {
            await this.dataSource.query(
              "UPDATE parent_messages SET status = 'SKIPPED', error = 'bepul limit tugadi (obuna yo‘q)' WHERE id = ?",
              [id],
            );
            return;
          }
          const text = this.compose(kind, language, payload);
          const found = await this.resolvePhoto(
            kind,
            payload,
            Number(row.personId),
            new Date(row.createdAt as string),
          );
          if (found.wait) {
            // Turniket rasmi hali yuklanmagan: 20 soniyadan keyin qayta uriniladi (ko‘pi bilan 3 daqiqa).
            await this.dataSource.query(
              'UPDATE parent_messages SET sendAfter = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 20 SECOND) WHERE id = ?',
              [id],
            );
            return;
          }
          const photo = found.photo;
          let photoNote: string | null = found.note;
          let sentWithPhoto = false;
          if (photo) {
            try {
              await this.telegram.sendPhoto(str(row.chatId), photo, text);
              sentWithPhoto = true;
            } catch (photoError) {
              // Rasm bilan bo‘lmadi (masalan, fayl muammosi): oddiy matn yuboriladi.
              // Bot bloklangan bo‘lsa, matn yuborishda xuddi shu xato qayta chiqadi va quyida hal qilinadi.
              if (
                photoError instanceof TelegramError &&
                photoError.code === 429
              )
                throw photoError;
              photoNote =
                `Rasm yuborilmadi: ${(photoError as Error).message}`.slice(
                  0,
                  190,
                );
            }
          }
          if (!sentWithPhoto)
            await this.telegram.sendMessage(str(row.chatId), text);
          await this.dataSource.query(
            "UPDATE parent_messages SET status = 'SENT', sentAt = UTC_TIMESTAMP(3), attempts = attempts + 1, error = ?, sentText = ?, withPhoto = ? WHERE id = ?",
            [
              photoNote,
              text.slice(0, 4000),
              sentWithPhoto ? (found.source === 'EVENT' ? 2 : 1) : 0,
              id,
            ],
          );
          // Bepul limit hisobi (faqat keldi/chiqdi/kelmadi; to‘lov yoqilgan va obunasiz ota-ona uchun).
          if (billable)
            await this.billing.recordUse(
              Number(row.linkId),
              str(row.chatId),
              language,
            );
        } catch (error) {
          const failure =
            error instanceof TelegramError
              ? error
              : new TelegramError(String(error), null);
          if (failure.code === 429) {
            await this.dataSource.query(
              'UPDATE parent_messages SET sendAfter = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND) WHERE id = ?',
              [failure.retryAfter ?? 5, id],
            );
            stop = true; // umumiy chegaraga yetdik — keyingi tickda
            return;
          }
          if (failure.code === 403 || failure.code === 400) {
            // Bot bloklangan yoki chat yo‘q: akkaunt «bloklangan» deb belgilanadi, xabar o‘tkazib yuboriladi.
            // Faqat chat haqiqatan yo‘q/bloklangan bo‘lsa belgilanadi; boshqa 400 (xabar/rasm muammosi) akkauntni bloklamaydi.
            if (
              failure.code === 403 ||
              /chat not found|user is deactivated|PEER_ID_INVALID|blocked/i.test(
                failure.message,
              )
            )
              await this.dataSource.query(
                'UPDATE parent_telegram_links SET blockedAt = UTC_TIMESTAMP(3) WHERE id = ?',
                [Number(row.linkId)],
              );
            await this.dataSource.query(
              "UPDATE parent_messages SET status = 'SKIPPED', error = ? WHERE id = ?",
              [failure.message.slice(0, 190), id],
            );
          } else {
            const attempts = Number(row.attempts) + 1;
            await this.dataSource.query(
              `UPDATE parent_messages
                  SET attempts = ?, error = ?, status = ?, sendAfter = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND)
                WHERE id = ?`,
              [
                attempts,
                failure.message.slice(0, 190),
                attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
                60 * attempts,
                id,
              ],
            );
          }
        }
        await new Promise<void>((resolve) => setTimeout(resolve, PAUSE_MS));
      };

      // Parallel yuborish: har bir chat uchun xabarlar ketma-ket (Telegram: bir chatga ~1 xabar/soniya),
      // turli chatlarga Tizim sozlamalaridagi soncha oqimda (umumiy ~25–30 xabar/soniyadan oshmasin).
      const byChat = new Map<string, Row[]>();
      for (const row of rows) {
        const key = str(row.chatId);
        const list = byChat.get(key);
        if (list) list.push(row);
        else byChat.set(key, [row]);
      }
      const queue = [...byChat.values()];
      const workers = Array.from(
        { length: Math.min(this.concurrency(), queue.length) },
        async () => {
          for (let group = queue.shift(); group; group = queue.shift()) {
            for (const row of group) {
              if (stop) return;
              await handle(row);
            }
          }
        },
      );
      await Promise.all(workers);
    } catch (error) {
      this.logger.error(`Xabar yuborish tsikli: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
