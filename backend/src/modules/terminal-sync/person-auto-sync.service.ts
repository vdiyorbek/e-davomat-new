import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';

import { NotificationsService } from '../notifications/notifications.service';
import { UPSERT_REQUEST_SQL } from '../person-auto-sync/person-auto-sync-requests.service';
import {
  AUTO_SYNC_DEBOUNCE_SECONDS,
  AUTO_SYNC_DRAIN_LIMIT,
  AUTO_SYNC_MAX_FAILURES,
  AUTO_SYNC_NON_RETRYABLE_CODES,
  AUTO_SYNC_RETRY_DAYS,
  AUTO_SYNC_STALLED_AFTER_HOURS,
  AUTO_SYNC_STALLED_NOTIFY_UNTIL_HOURS,
  AUTO_SYNC_START_LOOKBACK_DAYS,
  tashkentDate,
} from '../person-auto-sync/person-auto-sync.rules';
import { SettingsService } from '../system-settings/settings.service';
import { TerminalBrand } from '../terminals/enums/terminal-brand.enum';
import { getTerminalHealthStatus } from '../terminals/terminal-health.rules';
import { UserRole } from '../users/enums/user-role.enum';
import {
  PersonSyncBatchItem,
  PersonSyncBatchItemStatus,
} from './person-sync-batch-item.entity';
import {
  PersonSyncBatch,
  PersonSyncBatchSource,
  PersonSyncBatchStatus,
  PersonSyncBatchType,
} from './person-sync-batch.entity';
import { PersonSyncDispatcherService } from './person-sync-dispatcher.service';

/** Bir vaqtda faqat bitta jarayon paket yaratadi (drain va skaner uchun umumiy). */
const LOCK_NAME = 'edav:person-auto-sync';

/** Rejalashtirish bir so‘rovda ko‘pi bilan shuncha shaxsni ko‘radi. */
const PLAN_CHUNK = 200;

/** Qayta urinishda bir skanerda ko‘pi bilan shuncha juftlik. */
const RETRY_PER_SCAN = 500;

/** Kelmay qolgan eski so‘rovlar (kunlar) o‘chiriladi: kutilmagan ommaviy yuklashga yo‘l qo‘ymaymiz. */
const STALE_REQUEST_DAYS = 3;

export interface AutoSyncPlanRequest {
  personId: number;
  /**
   * `true` — kameradagi yozuv qayta yoziladi (rasm almashgan yoki oldingi urinish yiqilgan).
   * `false` — faqat terminalda yo‘q bo‘lsagina yuklanadi.
   */
  force: boolean;
  /** Berilsa — faqat shu terminal uchun (qayta urinish). */
  terminalId?: number;
}

export interface AutoSyncPair {
  personId: number;
  terminalId: number;
}

export interface AutoSyncScanResult {
  /** Bugungi «a’zolik boshlandi» tekshiruvi bajarildi. */
  startChecked: boolean;
  /** Qayta urinish uchun yaratilgan juftliklar. */
  retried: number;
  /** Bildirishnoma yuborilgan terminallar. */
  stalledTerminals: number;
  /** Eskirib o‘chirilgan so‘rovlar. */
  purged: number;
}

interface DueRow {
  personId: number | string;
  reason: string;
  version: number | string;
}

interface Candidate {
  personId: number;
  terminalId: number;
  brand: TerminalBrand;
  force: boolean;
}

interface UnresolvedRow {
  terminalId: number | string;
  personId: number | string;
  failures: number | string;
  ageHours: number | string;
  lastId: number | string;
  newestId: number | string;
  lastStatus: PersonSyncBatchItemStatus;
  lastErrorCode: string | null;
}

interface Unresolved {
  terminalId: number;
  personId: number;
  failures: number;
  ageHours: number;
  lastStatus: PersonSyncBatchItemStatus;
  lastErrorCode: string | null;
  /** Oxirgi urinishdan keyin yangi yozuv yo‘q (kutilayotgan qayta urinish yo‘q). */
  isLatest: boolean;
}

const BATCH_ITEM_CHUNK = 200;

/**
 * Yangi shaxslarni terminalga avtomatik yuklash.
 *
 * Oqim:
 *  1. Rasm yuklanganda / a’zolik yaratilganda `person_auto_sync_requests` ga so‘rov yoziladi
 *     (`PersonAutoSyncRequestsService`) — bu asosiy jarayonni sekinlashtirmaydi va yo‘qolmaydi.
 *  2. `drain()` (har 10 soniya) 10 soniyadan beri o‘zgarmagan so‘rovlarni oladi, kimga/qaysi
 *     terminalga yuklashni hal qiladi (`plan`) va oddiy «Ommaviy yuklash» kabi AUTO paket yaratadi.
 *     Yuklashning o‘zini mavjud navbat (dispatcher → processor) bajaradi.
 *  3. `scan()` (soatiga bir marta) muvaffaqiyatsiz urinishlarni qayta uradi, kelajakda boshlanadigan
 *     a’zoliklarni tutib oladi va 24 soatdan beri yuklanmaganlar haqida SUPER_ADMIN ga xabar beradi.
 */
@Injectable()
export class PersonAutoSyncService {
  private readonly logger = new Logger(PersonAutoSyncService.name);

  private draining = false;
  private scanning = false;
  private lastStartCheckDay: string | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly dispatcher: PersonSyncDispatcherService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── drain ─────────────────────────────

  @Cron('*/10 * * * * *', {
    name: 'person-auto-sync-drain',
    timeZone: 'Asia/Tashkent',
  })
  async drainCron(): Promise<void> {
    await this.drain();
  }

  /** Kutib turgan so‘rovlardan AUTO paket yaratadi. Yaratilgan juftliklar sonini qaytaradi. */
  async drain(): Promise<number> {
    if (!this.settings.getBool('autoPersonSyncEnabled')) return 0;

    if (this.draining) return 0;
    this.draining = true;

    try {
      const outcome = await this.withLock(0, (runner) =>
        this.drainLocked(runner),
      );

      return outcome.acquired ? outcome.value : 0;
    } catch (error: unknown) {
      this.logger.error(
        `Avto-yuklash (drain): ${
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error)
        }`,
      );

      return 0;
    } finally {
      this.draining = false;
    }
  }

  private async drainLocked(runner: QueryRunner): Promise<number> {
    const due = await runner.manager.query<DueRow[]>(
      `SELECT personId, reason, version
         FROM person_auto_sync_requests
        WHERE updatedAt < (NOW(3) - INTERVAL ${AUTO_SYNC_DEBOUNCE_SECONDS} SECOND)
        ORDER BY updatedAt ASC
        LIMIT ${AUTO_SYNC_DRAIN_LIMIT}`,
    );

    if (due.length === 0) return 0;

    const pairs = await this.plan(
      due.map((row) => ({
        personId: Number(row.personId),
        force: row.reason === 'REFRESH',
      })),
      runner.manager,
    );

    await runner.startTransaction();

    try {
      if (pairs.length > 0) {
        await this.createBatch(runner.manager, pairs);
      }

      await this.deleteProcessed(runner.manager, due);

      await runner.commitTransaction();
    } catch (error: unknown) {
      if (runner.isTransactionActive) {
        await runner.rollbackTransaction();
      }

      throw error;
    }

    if (pairs.length > 0) {
      this.logger.log(
        `Avto-yuklash: ${due.length} ta shaxsdan ${pairs.length} ta yuklash topshirig‘i yaratildi`,
      );

      this.dispatcher.kick();
    }

    return pairs.length;
  }

  /**
   * Qayta ishlangan so‘rovlarni o‘chiradi. Qayta ishlash paytida yangi so‘rov kelgan bo‘lsa
   * (`version` oshgan) — u o‘chirilmaydi va keyingi siklda alohida ishlanadi.
   */
  private async deleteProcessed(
    manager: EntityManager,
    rows: DueRow[],
  ): Promise<void> {
    for (let offset = 0; offset < rows.length; offset += 100) {
      const chunk = rows.slice(offset, offset + 100);

      await manager.query(
        `DELETE FROM person_auto_sync_requests
          WHERE (personId, version) IN (${chunk.map(() => '(?, ?)').join(', ')})`,
        chunk.flatMap((row) => [Number(row.personId), Number(row.version)]),
      );
    }
  }

  // ───────────────────────────── plan ──────────────────────────────

  /**
   * Qaysi shaxs qaysi terminalga yuklanishini aniqlaydi (hech narsa yozmaydi).
   *
   * Shaxs yuklanadi, agar: rasmi bor, o‘chirilmagan, bugun faol a’zoligi bor, maktabida
   * avto-yuklash yoqilgan faol terminal bor va:
   *  - shu juftlik uchun avto-yuklash kutib turmagan (yoki yuklanayotgan bo‘lsa va rasm almashgan);
   *  - Hikvision: terminalda hali tasdiqlanmagan (rasm almashtirilmaydi);
   *  - FaceAI: `force` bo‘lsa har doim; aks holda hali muvaffaqiyatli yuklanmagan bo‘lsa.
   */
  async plan(
    requests: AutoSyncPlanRequest[],
    manager: EntityManager,
  ): Promise<AutoSyncPair[]> {
    const planned: AutoSyncPair[] = [];

    for (let offset = 0; offset < requests.length; offset += PLAN_CHUNK) {
      planned.push(
        ...(await this.planChunk(
          requests.slice(offset, offset + PLAN_CHUNK),
          manager,
        )),
      );
    }

    return planned.sort(
      (a, b) => a.terminalId - b.terminalId || a.personId - b.personId,
    );
  }

  private async planChunk(
    requests: AutoSyncPlanRequest[],
    manager: EntityManager,
  ): Promise<AutoSyncPair[]> {
    const requestedIds = [...new Set(requests.map((item) => item.personId))];

    if (requestedIds.length === 0) return [];

    const today = tashkentDate();

    const personRows: Array<{ id: number | string }> = await manager.query(
      `SELECT id FROM persons
        WHERE id IN (?) AND deletedAt IS NULL
          AND photoUrl IS NOT NULL AND photoUrl <> ''`,
      [requestedIds],
    );

    const eligible = new Set(personRows.map((row) => Number(row.id)));

    if (eligible.size === 0) return [];

    const membershipRows: Array<{
      personId: number | string;
      schoolId: number | string;
    }> = await manager.query(
      `SELECT DISTINCT personId, schoolId FROM school_memberships
        WHERE personId IN (?) AND startDate <= ?
          AND (endDate IS NULL OR endDate > ?)`,
      [[...eligible], today, today],
    );

    const schoolsByPerson = new Map<number, Set<number>>();

    for (const row of membershipRows) {
      const personId = Number(row.personId);
      const schools = schoolsByPerson.get(personId) ?? new Set<number>();
      schools.add(Number(row.schoolId));
      schoolsByPerson.set(personId, schools);
    }

    const schoolIds = [
      ...new Set(membershipRows.map((row) => Number(row.schoolId))),
    ];

    if (schoolIds.length === 0) return [];

    const terminalRows: Array<{
      id: number | string;
      schoolId: number | string;
      brand: TerminalBrand;
    }> = await manager.query(
      `SELECT id, schoolId, brand FROM terminals
        WHERE schoolId IN (?) AND autoPersonSync = 1
          AND isActive = 1 AND archivedAt IS NULL`,
      [schoolIds],
    );

    const terminalsBySchool = new Map<
      number,
      Array<{ id: number; brand: TerminalBrand }>
    >();

    for (const row of terminalRows) {
      const schoolId = Number(row.schoolId);
      const list = terminalsBySchool.get(schoolId) ?? [];
      list.push({ id: Number(row.id), brand: row.brand });
      terminalsBySchool.set(schoolId, list);
    }

    const candidates = new Map<string, Candidate>();

    for (const request of requests) {
      if (!eligible.has(request.personId)) continue;

      for (const schoolId of schoolsByPerson.get(request.personId) ?? []) {
        for (const terminal of terminalsBySchool.get(schoolId) ?? []) {
          if (
            request.terminalId !== undefined &&
            request.terminalId !== terminal.id
          ) {
            continue;
          }

          const key = `${request.personId}:${terminal.id}`;
          const previous = candidates.get(key);

          candidates.set(key, {
            personId: request.personId,
            terminalId: terminal.id,
            brand: terminal.brand,
            force: request.force || (previous?.force ?? false),
          });
        }
      }
    }

    if (candidates.size === 0) return [];

    const personIds = [
      ...new Set([...candidates.values()].map((item) => item.personId)),
    ];
    const terminalIds = [
      ...new Set([...candidates.values()].map((item) => item.terminalId)),
    ];

    const blocked = new Set<string>();

    // 1) Allaqachon navbatda turgan/yuklanayotgan yozuvlar.
    //    Avto-paketdagi kutayotgan yozuv joriy rasmni o‘zi o‘qiydi — qayta yaratmaymiz.
    //    Qo‘lda yaratilgan ommaviy paketning kutayotgan yozuvi esa soatlar kutishi mumkin,
    //    shuning uchun uni hisobga olmaymiz. YUKLANAYOTGAN yozuv eski rasmni o‘qigan bo‘lishi
    //    mumkin: rasm almashgan bo‘lsa (`force`) yana bitta yozuv yaratiladi.
    const inFlight: Array<{
      personId: number | string;
      terminalId: number | string;
      status: string;
      source: string;
    }> = await manager.query(
      `SELECT i.personId, i.terminalId, i.status, b.source
         FROM person_sync_batch_items i
         INNER JOIN person_sync_batches b ON b.id = i.batchId
        WHERE i.personId IN (?) AND i.terminalId IN (?)
          AND i.status IN ('PENDING', 'QUEUED', 'RUNNING')`,
      [personIds, terminalIds],
    );

    for (const row of inFlight) {
      const key = `${Number(row.personId)}:${Number(row.terminalId)}`;
      const candidate = candidates.get(key);

      if (!candidate) continue;

      const running = row.status === 'RUNNING';

      if (
        (!running && row.source === 'AUTO') ||
        (running && !candidate.force)
      ) {
        blocked.add(key);
      }
    }

    // 2) Hikvision: terminalda allaqachon tasdiqlangan shaxsga tegmaymiz (rasm almashtirilmaydi).
    const hasHikvision = [...candidates.values()].some(
      (item) => item.brand !== TerminalBrand.FACEAI,
    );

    if (hasHikvision) {
      const verified: Array<{
        personId: number | string;
        terminalId: number | string;
      }> = await manager.query(
        `SELECT personId, terminalId FROM terminal_person_sync
          WHERE personId IN (?) AND terminalId IN (?) AND status = 'VERIFIED'`,
        [personIds, terminalIds],
      );

      for (const row of verified) {
        const key = `${Number(row.personId)}:${Number(row.terminalId)}`;
        const candidate = candidates.get(key);

        if (candidate && candidate.brand !== TerminalBrand.FACEAI) {
          blocked.add(key);
        }
      }
    }

    // 3) FaceAI: `force` bo‘lmasa — oldin muvaffaqiyatli yuklangan bo‘lsa, qayta yozmaymiz
    //    (kameradan olib tashlash daqiqalari uchun ham: kirish paytida yozuv o‘chib turmasin).
    const hasFaceAiEnsure = [...candidates.values()].some(
      (item) => item.brand === TerminalBrand.FACEAI && !item.force,
    );

    if (hasFaceAiEnsure) {
      const done: Array<{
        personId: number | string;
        terminalId: number | string;
      }> = await manager.query(
        `SELECT DISTINCT personId, terminalId FROM person_sync_batch_items
          WHERE personId IN (?) AND terminalId IN (?) AND status = 'SUCCESS'`,
        [personIds, terminalIds],
      );

      for (const row of done) {
        const key = `${Number(row.personId)}:${Number(row.terminalId)}`;
        const candidate = candidates.get(key);

        if (
          candidate &&
          candidate.brand === TerminalBrand.FACEAI &&
          !candidate.force
        ) {
          blocked.add(key);
        }
      }
    }

    return [...candidates.entries()]
      .filter(([key]) => !blocked.has(key))
      .map(([, item]) => ({
        personId: item.personId,
        terminalId: item.terminalId,
      }));
  }

  /**
   * AUTO paket va uning yozuvlarini yaratadi (chaqiruvchi tranzaksiyani ochgan bo‘lishi kerak).
   * Barcha yozuvlar saqlangandan keyingina paket `QUEUED` bo‘ladi — dispatcher shundan keyin oladi.
   */
  async createBatch(
    manager: EntityManager,
    pairs: AutoSyncPair[],
  ): Promise<string> {
    const batches = manager.getRepository(PersonSyncBatch);

    const batch = await batches.save(
      batches.create({
        requestedByUserId: null,
        type: PersonSyncBatchType.BOTH,
        source: PersonSyncBatchSource.AUTO,
        terminalCount: new Set(pairs.map((pair) => pair.terminalId)).size,
        totalItems: pairs.length,
        queuedItems: 0,
        status: PersonSyncBatchStatus.QUEUING,
        finishedAt: null,
      }),
    );

    const items = manager.getRepository(PersonSyncBatchItem);

    for (let offset = 0; offset < pairs.length; offset += BATCH_ITEM_CHUNK) {
      await items.insert(
        pairs.slice(offset, offset + BATCH_ITEM_CHUNK).map((pair) => ({
          batchId: batch.id,
          terminalId: pair.terminalId,
          personId: pair.personId,
          jobId: null,
          status: PersonSyncBatchItemStatus.PENDING,
          attempts: 0,
          errorCode: null,
          startedAt: null,
          finishedAt: null,
        })),
      );
    }

    await batches.update(
      { id: batch.id },
      { status: PersonSyncBatchStatus.QUEUED },
    );

    return batch.id;
  }

  // ───────────────────────────── scan ──────────────────────────────

  @Cron('17 * * * *', {
    name: 'person-auto-sync-scan',
    timeZone: 'Asia/Tashkent',
  })
  async scanCron(): Promise<void> {
    await this.scan();
  }

  /**
   * Soatlik tekshiruv:
   *  - kelajakda boshlanadigan a’zoliklar boshlandi — so‘rov yoziladi (kuniga bir marta);
   *  - muvaffaqiyatsiz avto-yuklashlar qayta uriladi (terminal «Offline» bo‘lmasa);
   *  - 24 soatdan beri yuklanmaganlar haqida SUPER_ADMIN ga bildirishnoma.
   */
  async scan(now: Date = new Date()): Promise<AutoSyncScanResult | null> {
    if (!this.settings.getBool('autoPersonSyncEnabled')) return null;

    if (this.scanning) return null;
    this.scanning = true;

    try {
      const outcome = await this.withLock(20, (runner) =>
        this.scanLocked(runner, now),
      );

      return outcome.acquired ? outcome.value : null;
    } catch (error: unknown) {
      this.logger.error(
        `Avto-yuklash (skaner): ${
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error)
        }`,
      );

      return null;
    } finally {
      this.scanning = false;
    }
  }

  private async scanLocked(
    runner: QueryRunner,
    now: Date,
  ): Promise<AutoSyncScanResult> {
    const manager = runner.manager;

    const purged = await this.purgeStale(manager);
    const startChecked = await this.requestStartedMemberships(manager, now);

    const unresolved = await this.loadUnresolved(manager, now);

    const retried = await this.retryFailed(runner, unresolved, now);
    const stalledTerminals = await this.notifyStalled(manager, unresolved, now);

    return { startChecked, retried, stalledTerminals, purged };
  }

  private async purgeStale(manager: EntityManager): Promise<number> {
    const result: { affectedRows?: number } = await manager.query(
      `DELETE FROM person_auto_sync_requests
        WHERE updatedAt < (NOW(3) - INTERVAL ${STALE_REQUEST_DAYS} DAY)`,
    );

    return Number(result?.affectedRows ?? 0);
  }

  /**
   * A’zolik yaratilganda hali boshlanmagan bo‘lsa (kelajak sanasi), o‘sha paytda so‘rov yozilmaydi.
   * Boshlangan kuni shu yerda tutib olinadi. Shaxs terminalda allaqachon bo‘lsa, `plan` uni o‘tkazib yuboradi.
   */
  private async requestStartedMemberships(
    manager: EntityManager,
    now: Date,
  ): Promise<boolean> {
    const today = tashkentDate(now);

    if (this.lastStartCheckDay === today) return false;

    const from = tashkentDate(now, -AUTO_SYNC_START_LOOKBACK_DAYS);

    await manager.query(
      `INSERT INTO person_auto_sync_requests (personId, reason)
       SELECT DISTINCT p.id, 'ENSURE'
         FROM school_memberships m
         INNER JOIN persons p
           ON p.id = m.personId
          AND p.deletedAt IS NULL
          AND p.photoUrl IS NOT NULL AND p.photoUrl <> ''
         INNER JOIN terminals t
           ON t.schoolId = m.schoolId
          AND t.autoPersonSync = 1
          AND t.isActive = 1
          AND t.archivedAt IS NULL
        WHERE m.startDate >= ? AND m.startDate <= ?
          AND (m.endDate IS NULL OR m.endDate > ?)
       ${UPSERT_REQUEST_SQL}`,
      [from, today, today],
    );

    this.lastStartCheckDay = today;

    return true;
  }

  /**
   * Hali hal bo‘lmagan avto-yuklash xatolari: shaxs-terminal juftligi bo‘yicha, oxirgi
   * muvaffaqiyatli/o‘tkazib yuborilgan yuklashdan keyingilari. Shaxs hali ham yuklanishi kerak
   * bo‘lgan holatdagina (rasm bor, faol a’zolik, terminalda avto-yuklash yoqilgan) hisoblanadi.
   *
   * Paketlar `createdAt` bo‘yicha qayta urinish oynasi (7 kun) bilan cheklangan: bunday chegarasiz
   * so‘rov MySQL da barcha avto-paketlarni terminallar bilan birlashtirib o‘qiydi va paketlar yillar
   * davomida to‘planib borgani sari sekinlashadi (18 000 paketda ~4,4 s, chegara bilan ~0,4 s).
   */
  private async loadUnresolved(
    manager: EntityManager,
    now: Date,
  ): Promise<Unresolved[]> {
    const today = tashkentDate(now);

    const rows: UnresolvedRow[] = await manager.query(
      `SELECT g.terminalId, g.personId, g.failures, g.ageHours, g.lastId,
              l.status AS lastStatus, l.errorCode AS lastErrorCode,
              (SELECT MAX(n.id) FROM person_sync_batch_items n
                WHERE n.personId = g.personId AND n.terminalId = g.terminalId) AS newestId
         FROM (
           SELECT i.terminalId, i.personId,
                  COUNT(*) AS failures,
                  TIMESTAMPDIFF(HOUR, MIN(i.createdAt), NOW(3)) AS ageHours,
                  MAX(i.id) AS lastId
             FROM person_sync_batch_items i
             INNER JOIN person_sync_batches b
               ON b.id = i.batchId AND b.source = 'AUTO'
              AND b.createdAt >= (NOW(3) - INTERVAL ${AUTO_SYNC_RETRY_DAYS} DAY)
            WHERE i.status IN ('FAILED', 'UNCERTAIN')
              AND i.createdAt >= (NOW(3) - INTERVAL ${AUTO_SYNC_RETRY_DAYS} DAY)
              AND i.id > COALESCE((
                    SELECT MAX(s.id) FROM person_sync_batch_items s
                     WHERE s.personId = i.personId AND s.terminalId = i.terminalId
                       AND s.status IN ('SUCCESS', 'SKIPPED')), 0)
              AND NOT EXISTS (
                    SELECT 1 FROM terminal_person_sync v
                     WHERE v.personId = i.personId AND v.terminalId = i.terminalId
                       AND v.status = 'VERIFIED')
              AND EXISTS (
                    SELECT 1
                      FROM persons p
                      INNER JOIN school_memberships m
                        ON m.personId = p.id AND m.startDate <= ?
                       AND (m.endDate IS NULL OR m.endDate > ?)
                      INNER JOIN terminals t
                        ON t.id = i.terminalId AND t.schoolId = m.schoolId
                       AND t.autoPersonSync = 1 AND t.isActive = 1
                       AND t.archivedAt IS NULL
                     WHERE p.id = i.personId AND p.deletedAt IS NULL
                       AND p.photoUrl IS NOT NULL AND p.photoUrl <> '')
            GROUP BY i.terminalId, i.personId
            LIMIT 5000
         ) g
         INNER JOIN person_sync_batch_items l ON l.id = g.lastId`,
      [today, today],
    );

    return rows.map((row) => ({
      terminalId: Number(row.terminalId),
      personId: Number(row.personId),
      failures: Number(row.failures),
      ageHours: Number(row.ageHours),
      lastStatus: row.lastStatus,
      lastErrorCode: row.lastErrorCode,
      isLatest: String(row.lastId) === String(row.newestId),
    }));
  }

  /** Muvaffaqiyatsiz juftliklar uchun yangi AUTO paket (terminal «Offline» bo‘lmasa). */
  private async retryFailed(
    runner: QueryRunner,
    unresolved: Unresolved[],
    now: Date,
  ): Promise<number> {
    const candidates = unresolved
      .filter(
        (item) =>
          item.lastStatus === PersonSyncBatchItemStatus.FAILED &&
          item.isLatest &&
          item.failures < AUTO_SYNC_MAX_FAILURES &&
          !(
            item.lastErrorCode !== null &&
            AUTO_SYNC_NON_RETRYABLE_CODES.includes(item.lastErrorCode)
          ),
      )
      .slice(0, RETRY_PER_SCAN);

    if (candidates.length === 0) return 0;

    const manager = runner.manager;

    const offline = await this.offlineTerminalIds(
      manager,
      [...new Set(candidates.map((item) => item.terminalId))],
      now,
    );

    const requests: AutoSyncPlanRequest[] = candidates
      .filter((item) => !offline.has(item.terminalId))
      .map((item) => ({
        personId: item.personId,
        terminalId: item.terminalId,
        force: true,
      }));

    if (requests.length === 0) return 0;

    const pairs = await this.plan(requests, manager);

    if (pairs.length === 0) return 0;

    await runner.startTransaction();

    try {
      await this.createBatch(manager, pairs);

      await runner.commitTransaction();
    } catch (error: unknown) {
      if (runner.isTransactionActive) {
        await runner.rollbackTransaction();
      }

      throw error;
    }

    this.logger.log(
      `Avto-yuklash: ${pairs.length} ta muvaffaqiyatsiz yuklash qayta uriladi`,
    );

    this.dispatcher.kick();

    return pairs.length;
  }

  private async offlineTerminalIds(
    manager: EntityManager,
    terminalIds: number[],
    now: Date,
  ): Promise<Set<number>> {
    if (terminalIds.length === 0) return new Set();

    const rows: Array<{
      id: number | string;
      isActive: number | boolean;
      archivedAt: Date | null;
      lastCheckedAt: Date | null;
      lastSeenAt: Date | null;
      consecutiveFailures: number | string;
    }> = await manager.query(
      `SELECT id, isActive, archivedAt, lastCheckedAt, lastSeenAt, consecutiveFailures
         FROM terminals WHERE id IN (?)`,
      [terminalIds],
    );

    const offline = new Set<number>();

    for (const row of rows) {
      const status = getTerminalHealthStatus(
        {
          archivedAt: row.archivedAt,
          isActive: Boolean(row.isActive),
          lastCheckedAt: row.lastCheckedAt,
          lastSeenAt: row.lastSeenAt,
          consecutiveFailures: Number(row.consecutiveFailures),
        },
        now.getTime(),
      );

      if (status === 'OFFLINE') {
        offline.add(Number(row.id));
      }
    }

    return offline;
  }

  /**
   * 24 soatdan beri yuklanmagan shaxslar haqida: terminal bo‘yicha bitta bildirishnoma,
   * kuniga bir marta (`dedupeKey`), 72 soatgacha eslatiladi.
   */
  private async notifyStalled(
    manager: EntityManager,
    unresolved: Unresolved[],
    now: Date,
  ): Promise<number> {
    const stalled = unresolved.filter(
      (item) =>
        item.ageHours >= AUTO_SYNC_STALLED_AFTER_HOURS &&
        item.ageHours < AUTO_SYNC_STALLED_NOTIFY_UNTIL_HOURS,
    );

    if (stalled.length === 0) return 0;

    const counts = new Map<number, number>();

    for (const item of stalled) {
      counts.set(item.terminalId, (counts.get(item.terminalId) ?? 0) + 1);
    }

    const terminalRows: Array<{ id: number | string; name: string }> =
      await manager.query(`SELECT id, name FROM terminals WHERE id IN (?)`, [
        [...counts.keys()],
      ]);

    const names = new Map(
      terminalRows.map((row) => [Number(row.id), row.name]),
    );

    const adminRows: Array<{ id: number | string }> = await manager.query(
      `SELECT id FROM users WHERE role = ? AND isActive = 1`,
      [UserRole.SUPER_ADMIN],
    );

    if (adminRows.length === 0) return 0;

    const day = tashkentDate(now);

    await this.notifications.notify(
      adminRows.flatMap((admin) =>
        [...counts.entries()].map(([terminalId, count]) => ({
          userId: Number(admin.id),
          type: 'AUTO_SYNC_STALLED' as const,
          payload: {
            terminalId,
            terminal: names.get(terminalId) ?? `#${terminalId}`,
            count,
            hours: AUTO_SYNC_STALLED_AFTER_HOURS,
          },
          dedupeKey: `auto-sync-stalled:${terminalId}:${day}`,
        })),
      ),
    );

    return counts.size;
  }

  // ───────────────────────────── lock ──────────────────────────────

  /**
   * MySQL advisory lock: bir nechta backend jarayoni bo‘lsa ham paketni bitta jarayon yaratadi.
   * Lock olinmasa `acquired: false` qaytadi.
   */
  private async withLock<T>(
    waitSeconds: number,
    fn: (runner: QueryRunner) => Promise<T>,
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    const runner = this.dataSource.createQueryRunner();
    let connected = false;
    let locked = false;

    try {
      await runner.connect();
      connected = true;

      const rows = await runner.manager.query<
        Array<{ acquired: number | string | null }>
      >('SELECT GET_LOCK(?, ?) AS acquired', [LOCK_NAME, waitSeconds]);

      if (Number(rows[0]?.acquired) !== 1) {
        return { acquired: false };
      }

      locked = true;

      return { acquired: true, value: await fn(runner) };
    } finally {
      if (locked) {
        try {
          await runner.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
        } catch {
          // Ulanish uzilsa, MySQL lockni o‘zi bo‘shatadi.
        }
      }

      if (connected) {
        await runner.release();
      }
    }
  }
}
