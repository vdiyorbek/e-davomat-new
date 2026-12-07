import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';

import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import sharp from 'sharp';
import { DataSource } from 'typeorm';

import { NotificationsService } from '../notifications/notifications.service';
import { PersonPhotosService } from '../persons/person-photos.service';
import { SettingsService } from '../system-settings/settings.service';
import { INTERNAL_USER } from './internal-user';
import { str } from './str';

type Row = Record<string, unknown>;

export type FaceMatchStatus =
  | 'NO_FACE'
  | 'MANY_FACES'
  | 'SMALL_FACE'
  | 'NO_CANDIDATES'
  | 'NOT_MATCHED'
  | 'MATCHED'
  | 'ERROR';

export interface FaceMatchResult {
  status: FaceMatchStatus;
  personId?: number;
  name?: string;
  candidates: number;
  best?: number;
  second?: number;
  /** Ishonchsiz natijada: eng o‘xshash nomzodlar (ota-onaga tanlash uchun ko‘rsatiladi). */
  top?: FaceCandidate[];
}

export interface FaceCandidate {
  personId: number;
  name: string;
  className: string | null;
  percent: number;
}

interface EmbedReply {
  ok: boolean;
  error?: string;
  faces?: number;
  many?: boolean;
  embedding?: number[];
  size?: number;
}

interface CompareReply {
  ok: boolean;
  error?: string;
  sims?: { id: number; sim: number }[];
}

const CALL_TIMEOUT_MS = 45_000;
const MIN_FACE_PX = 60;
/** Model almashsa, keshdagi eski izlar yaroqsiz bo‘ladi: kalit shu belgi bilan solishtiriladi. */
const MODEL_TAG = 'arcface1';

/**
 * Ota-ona yuborgan rasmni shu tug‘ilgan sanali o‘quvchilar rasmlari bilan solishtiradi.
 * Algoritm: YuNet (yuzni topish) → tekislash → ArcFace R50 (512 o‘lchamli iz) → kosinus o‘xshashligi.
 * Hisob-kitob serverning o‘zida, alohida jarayonda (`scripts/face-worker.cjs`) bajariladi: rasmlar tashqi xizmatga
 * yuborilmaydi va ota-onaning rasmi saqlanmaydi. Chegaralar «Tizim sozlamalari → Telegram» da.
 */
@Injectable()
export class FaceMatchService implements OnModuleDestroy {
  private readonly logger = new Logger(FaceMatchService.name);
  private child: ChildProcess | null = null;
  private seq = 0;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly dataSource: DataSource,
    private readonly photos: PersonPhotosService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  get enabled(): boolean {
    return this.settings.getBool('faceLinkEnabled');
  }

  onModuleDestroy(): void {
    this.child?.kill();
  }

  private spawn(): ChildProcess {
    if (this.child && this.child.connected) return this.child;
    const child = fork(join(process.cwd(), 'scripts', 'face-worker.cjs'), [], {
      serialization: 'advanced',
      execArgv: [],
      env: { ...process.env, TF_CPP_MIN_LOG_LEVEL: '2' },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    child.on(
      'message',
      (message: { id?: number } & Record<string, unknown>) => {
        if (message.id === undefined) return;
        const waiting = this.pending.get(message.id);
        if (!waiting) return;
        clearTimeout(waiting.timer);
        this.pending.delete(message.id);
        waiting.resolve(message);
      },
    );
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      for (const [id, waiting] of this.pending) {
        clearTimeout(waiting.timer);
        waiting.reject(new Error('Yuz tanish jarayoni to‘xtadi'));
        this.pending.delete(id);
      }
    });
    child.on('error', (error) =>
      this.logger.error(`Yuz tanish jarayoni: ${error.message}`),
    );
    this.child = child;
    return child;
  }

  /** Bir vaqtda bitta so‘rov (og‘ir hisob-kitob): navbat bilan. */
  private call<T>(payload: Record<string, unknown>): Promise<T> {
    const run = (): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const id = ++this.seq;
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error('Yuz tanish vaqti tugadi'));
        }, CALL_TIMEOUT_MS);
        this.pending.set(id, {
          resolve: (value: unknown) => resolve(value as T),
          reject,
          timer,
        });
        try {
          this.spawn().send({ id, ...payload });
        } catch (error) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error as Error);
        }
      });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Rasmni bir xil ko‘rinishga keltiradi (yo‘nalish, 1280 px gacha) — telefon rasmlari katta bo‘ladi. */
  private normalize(buffer: Buffer): Promise<Buffer> {
    return sharp(buffer, { failOn: 'error' })
      .rotate()
      .resize({
        width: 1280,
        height: 1280,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer();
  }

  private async embed(buffer: Buffer): Promise<EmbedReply> {
    const reply = await this.call<EmbedReply>({
      type: 'embed',
      image: await this.normalize(buffer),
    });
    if (!reply.ok) throw new Error(reply.error ?? 'Yuz tanish xatosi');
    return reply;
  }

  /** O‘quvchi rasmining yuz izi: keshdan, rasm o‘zgargan bo‘lsa qayta hisoblanadi. */
  private async candidateEmbedding(
    personId: number,
    photoUrl: string,
  ): Promise<number[] | null> {
    const [cached]: Row[] = await this.dataSource.query(
      'SELECT photoUrl, embedding FROM person_face_embeddings WHERE personId = ?',
      [personId],
    );
    const cacheKey = `${photoUrl}#${MODEL_TAG}`;
    if (cached && str(cached.photoUrl ?? '') === cacheKey) {
      const blob = cached.embedding as Buffer | null;
      if (!blob || blob.length === 0) return null; // yuz topilmagan rasm
      const view = new Float32Array(
        blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength),
      );
      return Array.from(view);
    }
    let embedding: number[] | null = null;
    try {
      const photo = await this.photos.read(personId, INTERNAL_USER);
      const reply = await this.embed(photo);
      if (reply.embedding && !reply.many) embedding = reply.embedding;
    } catch (error) {
      this.logger.warn(`#${personId} rasmi: ${(error as Error).message}`);
      return null;
    }
    await this.dataSource.query(
      `INSERT INTO person_face_embeddings (personId, photoUrl, embedding) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE photoUrl = VALUES(photoUrl), embedding = VALUES(embedding)`,
      [
        personId,
        cacheKey,
        embedding ? Buffer.from(new Float32Array(embedding).buffer) : null,
      ],
    );
    return embedding;
  }

  /**
   * O‘quvchining ota yoki ona yozuviga ota-ona raqamini yozadi (bo‘sh joyga; ikkalasi band bo‘lsa tanlangan yozuv almashtiriladi, eski raqam tarixda qoladi).
   * Ota-ona avval farzandni o‘z ro‘yxatidan chiqargan bo‘lsa, qayta qo‘shilganda yana ko‘rinadi.
   * Bot va Mini App ham shuni ishlatadi.
   */
  async attachChild(
    personId: number,
    relation: 'FATHER' | 'MOTHER',
    phoneKey: string,
    source: 'FACE' | 'FACE_PICK' | 'ADMIN' = 'FACE',
    byUserId: number | null = null,
    note: string | null = null,
    options: {
      /** Ota-ona so‘rovi: band va mos kelmaydigan yozuv bo‘lsa, administrator tasdig‘iga yuboriladi. */
      requester?: { telegramUserId: number; chatId: number | null } | null;
      /** Administrator aniq tasdiqlagan: band yozuv almashtiriladi (eski raqam tarixda qoladi). */
      replace?: boolean;
    } = {},
  ): Promise<'OK' | 'SAME' | 'OCCUPIED' | 'PENDING' | 'CONFLICT'> {
    const rows: Row[] = await this.dataSource.query(
      'SELECT relation, phoneNumber, phoneKey FROM person_guardians WHERE personId = ?',
      [personId],
    );
    const [hidden]: Row[] = await this.dataSource.query(
      'SELECT 1 AS hidden FROM parent_hidden_children WHERE phoneKey = ? AND personId = ? LIMIT 1',
      [phoneKey, personId],
    );
    // Ota-ona bu farzandni o‘zi chiqargan: qayta qo‘shish faqat administrator tasdig‘i bilan.
    if (hidden && options.requester && !options.replace && source !== 'ADMIN') {
      const currentPhone = str(
        rows.find((item) => str(item.relation) === relation)?.phoneNumber ?? '',
      ).trim();
      const requestId = await this.createRequest(
        personId,
        relation,
        phoneKey,
        currentPhone,
        source,
        options.requester,
      );
      return requestId ? 'PENDING' : 'OCCUPIED';
    }
    await this.dataSource
      .query(
        'DELETE FROM parent_hidden_children WHERE phoneKey = ? AND personId = ?',
        [phoneKey, personId],
      )
      .catch(() => undefined);
    if (rows.some((row) => str(row.phoneKey ?? '') === phoneKey)) return 'SAME';
    const other = relation === 'FATHER' ? 'MOTHER' : 'FATHER';
    const phoneOf = (slot: string) =>
      str(
        rows.find((item) => str(item.relation) === slot)?.phoneNumber ?? '',
      ).trim();
    const free = (slot: string) => !phoneOf(slot);
    // Bo‘sh yozuv bo‘lsa — darhol yoziladi (tasdiq kerak emas).
    const slot = free(relation) ? relation : free(other) ? other : null;

    if (!slot && !options.replace) {
      if (options.requester) {
        const requestId = await this.createRequest(
          personId,
          relation,
          phoneKey,
          phoneOf(relation),
          source === 'ADMIN' ? 'FACE' : source,
          options.requester,
        );
        return requestId ? 'PENDING' : 'OCCUPIED';
      }
      // Administrator: almashtirish uchun aniq tasdiq kerak (jimgina yozilmaydi).
      return source === 'ADMIN' ? 'CONFLICT' : 'OCCUPIED';
    }

    const target = slot ?? relation;
    const previous = phoneOf(target);
    if (previous) {
      const prev = `Eski raqam: ${previous}`;
      note = note ? `${note} · ${prev}`.slice(0, 300) : prev;
    }
    await this.dataSource.query(
      `INSERT INTO person_guardians (personId, relation, phoneNumber) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE phoneNumber = VALUES(phoneNumber)`,
      [personId, target, `+998${phoneKey}`],
    );
    await this.dataSource
      .query(
        `INSERT INTO parent_child_audit (phoneKey, personId, action, source, byUserId, note)
         VALUES (?, ?, 'ATTACH', ?, ?, ?)`,
        [phoneKey, personId, source, byUserId, note],
      )
      .catch(() => undefined);
    return 'OK';
  }

  /** Mos kelmagan raqam uchun so‘rov yozadi va barcha Bosh administratorlarga bildirishnoma yuboradi. */
  private async createRequest(
    personId: number,
    relation: 'FATHER' | 'MOTHER',
    phoneKey: string,
    currentPhone: string,
    source: 'FACE' | 'FACE_PICK',
    requester: { telegramUserId: number; chatId: number | null },
  ): Promise<number | null> {
    const [pending]: Row[] = await this.dataSource.query(
      `SELECT id FROM parent_link_requests
        WHERE personId = ? AND phoneKey = ? AND status = 'PENDING' LIMIT 1`,
      [personId, phoneKey],
    );
    if (pending) return Number(pending.id);
    const result: { insertId?: number } = await this.dataSource.query(
      `INSERT INTO parent_link_requests
         (personId, relation, phoneKey, currentPhone, source, telegramUserId, chatId, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      [
        personId,
        relation,
        phoneKey,
        currentPhone ? `+998${currentPhone.slice(-9)}` : null,
        source,
        requester.telegramUserId,
        requester.chatId,
      ],
    );
    const id = Number(result.insertId ?? 0);
    const [person]: Row[] = await this.dataSource.query(
      'SELECT lastName, firstName FROM persons WHERE id = ?',
      [personId],
    );
    const student = person
      ? `${str(person.lastName)} ${str(person.firstName)}`.trim()
      : `#${personId}`;
    const admins: { id: number }[] = await this.dataSource.query(
      `SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND isActive = 1`,
    );
    await this.notifications
      .notify(
        admins.map((admin) => ({
          userId: Number(admin.id),
          type: 'PARENT_LINK_REQUEST' as const,
          payload: { requestId: id, personId, student },
          dedupeKey: `plr:${id}`,
        })),
      )
      .catch(() => undefined);
    return id || null;
  }

  /** Ota-ona ro‘yxatdan o‘quvchini o‘zi tanladi: nazorat uchun jadvalga yoziladi. */
  async recordPick(
    context: { telegramUserId: number; phoneKey: string | null },
    birthDate: string,
    pick: FaceCandidate,
  ): Promise<void> {
    this.logger.log(
      `Rasm bilan ulash [arcface]: tg=${context.telegramUserId} sana=${birthDate} natija=PICKED o‘quvchi=#${pick.personId} ${pick.name} ${pick.percent}%`,
    );
    await this.dataSource
      .query(
        `INSERT INTO face_link_attempts (telegramUserId, phoneKey, birthDate, candidates, best, outcome, personId, top)
         VALUES (?, ?, ?, 1, ?, 'PICKED', ?, ?)`,
        [
          context.telegramUserId,
          context.phoneKey,
          birthDate,
          pick.percent,
          pick.personId,
          JSON.stringify([
            { id: pick.personId, name: pick.name, sim: pick.percent },
          ]),
        ],
      )
      .catch(() => undefined);
  }

  /**
   * Ota-onaning rasmini tug‘ilgan sanasi mos (va ota-onalar xabari yoqilgan maktabdagi) o‘quvchilar bilan solishtiradi.
   * Natija har doim `face_link_attempts` ga yoziladi.
   */
  async match(
    photo: Buffer,
    birthDate: string,
    context: { telegramUserId: number; phoneKey: string | null },
  ): Promise<FaceMatchResult> {
    const startedAt = Date.now();
    let top = '';
    let topList: { id: number; name: string; sim: number }[] = [];
    const record = async (
      result: FaceMatchResult,
    ): Promise<FaceMatchResult> => {
      // pm2 logs: har urinish natijasi (nomzodlar ism-familiya va foiz bilan).
      this.logger.log(
        `Rasm bilan ulash [arcface]: tg=${context.telegramUserId} sana=${birthDate} natija=${result.status} nomzod=${result.candidates} eng yaxshi=${result.best ?? '-'}% ikkinchi=${result.second ?? '-'}% o‘quvchi=${result.personId ?? '-'}${top ? ` top=[${top}]` : ''} ${Date.now() - startedAt}ms`,
      );
      await this.dataSource
        .query(
          `INSERT INTO face_link_attempts (telegramUserId, phoneKey, birthDate, candidates, best, second, outcome, personId, top)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            context.telegramUserId,
            context.phoneKey,
            birthDate,
            result.candidates,
            result.best ?? null,
            result.second ?? null,
            result.status,
            result.personId ?? null,
            topList.length > 0 ? JSON.stringify(topList) : null,
          ],
        )
        .catch(() => undefined);
      return result;
    };
    try {
      const probe = await this.embed(photo);
      if (!probe.faces || !probe.embedding)
        return await record({ status: 'NO_FACE', candidates: 0 });
      if (probe.many)
        return await record({ status: 'MANY_FACES', candidates: 0 });
      if ((probe.size ?? 0) < MIN_FACE_PX)
        return await record({ status: 'SMALL_FACE', candidates: 0 });

      const people: Row[] = await this.dataSource.query(
        `SELECT DISTINCT p.id, p.firstName, p.lastName, p.photoUrl,
                (SELECT c.name FROM school_classes c WHERE c.id = m.classId) AS className
           FROM persons p
           JOIN school_memberships m ON m.personId = p.id AND m.type = 'STUDENT'
                AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))
                AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
           JOIN parent_notification_schools ps ON ps.schoolId = m.schoolId AND ps.enabled = 1
          WHERE p.birthDate = ? AND p.deletedAt IS NULL AND p.photoUrl IS NOT NULL
          LIMIT 80`,
        [birthDate],
      );
      const items: { id: number; embedding: number[] }[] = [];
      for (const person of people) {
        const embedding = await this.candidateEmbedding(
          Number(person.id),
          str(person.photoUrl),
        );
        if (embedding) items.push({ id: Number(person.id), embedding });
      }
      if (items.length === 0)
        return await record({ status: 'NO_CANDIDATES', candidates: 0 });

      const compared = await this.call<CompareReply>({
        type: 'compare',
        probe: probe.embedding,
        items,
      });
      if (!compared.ok || !compared.sims) throw new Error(compared.error);
      const sims = [...compared.sims].sort((a, b) => b.sim - a.sim);
      const nameOf = (id: number): string => {
        const row = people.find((person) => Number(person.id) === id);
        return `${str(row?.lastName ?? '')} ${str(row?.firstName ?? '')}`.trim();
      };
      topList = sims.slice(0, 5).map((item) => ({
        id: item.id,
        name: nameOf(item.id),
        sim: Math.round(item.sim * 100),
      }));
      top = topList
        .map((item) => `#${item.id} ${item.name}:${item.sim}%`)
        .join(' | ');
      const best = sims[0];
      const percent = (value: number) => Math.round(value * 100);
      if (!best)
        return await record({ status: 'NO_CANDIDATES', candidates: 0 });
      const threshold = this.settings.getInt('faceLinkMinScore') / 100;
      const margin = this.settings.getInt('faceLinkMinGap') / 100;
      const second = sims[1]?.sim ?? 0;
      const base = {
        candidates: items.length,
        best: percent(best.sim),
        second: percent(second),
      };
      // Bitta nomzod bo‘lsa — faqat chegara; bir nechta bo‘lsa — birinchisi ikkinchisidan aniq ustun bo‘lishi shart.
      const confident =
        best.sim >= threshold &&
        (sims.length === 1 || best.sim - second >= margin);
      if (!confident) {
        // Ota-onaga tanlash uchun eng o‘xshash 3 tagacha nomzod (sozlama yoqilgan bo‘lsa va chegaradan yuqori bo‘lsa).
        const listMin = this.settings.getInt('faceLinkListMin') / 100;
        const top = this.settings.getBool('faceLinkShowList')
          ? sims
              .filter((item) => item.sim >= listMin)
              .slice(0, 3)
              .map((item) => {
                const row = people.find(
                  (person) => Number(person.id) === item.id,
                );
                return {
                  personId: item.id,
                  name: `${str(row?.lastName ?? '')} ${str(row?.firstName ?? '')}`.trim(),
                  className: row?.className ? str(row.className) : null,
                  percent: percent(item.sim),
                };
              })
          : [];
        return await record({ status: 'NOT_MATCHED', ...base, top });
      }
      const person = people.find((row) => Number(row.id) === best.id);
      return await record({
        status: 'MATCHED',
        personId: best.id,
        name: `${str(person?.lastName ?? '')} ${str(person?.firstName ?? '')}`.trim(),
        ...base,
      });
    } catch (error) {
      this.logger.error(`Yuz tanish: ${(error as Error).message}`);
      return await record({ status: 'ERROR', candidates: 0 });
    }
  }
}
