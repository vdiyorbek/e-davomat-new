import {
  Logger,
  HttpException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from '../system-settings/settings.service';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PersonSyncTerminalLockService } from './person-sync-terminal-lock.service';
import { Terminal } from '../terminals/terminal.entity';
import { PersonSyncService } from '../terminals/person-sync.service';
import { FaceAiSyncService } from '../terminals/faceai-sync.service';
import {
  FaceAiStreamReplyError,
  FaceAiWrongPortError,
} from '../terminals/faceai.http';
import { TerminalBrand } from '../terminals/enums/terminal-brand.enum';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { User } from '../users/user.entity';
import { PersonSyncHistoryService } from './person-sync-history.service';
import { PersonSyncDispatcherService } from './person-sync-dispatcher.service';
import { TerminalClearHistoryService } from './terminal-clear-history.service';
import { PersonSyncBatchItemStatus } from './person-sync-batch-item.entity';
import { UserRole } from '../users/enums/user-role.enum';
import {
  PERSON_SYNC_JOB,
  PERSON_SYNC_QUEUE,
} from '../terminals/person-sync.constants';
import {
  TerminalPersonSyncCheck,
  TerminalPersonSyncCheckStatus,
} from './terminal-person-sync-check.entity';
/** Kamera JSON API o‘rniga ikkilik oqim yubordi: terminalda port noto‘g‘ri (tarixda va ro‘yxatda shu kod ko‘rinadi). */
export const WRONG_PORT_ERROR_CODE = 'CAMERA_WRONG_PORT';
/**
 * Kamera ketma-ket bir necha marta JSON o‘rniga video oqimi yubordi, lekin port to‘g‘ri (shu portdan avval JSON kelgan):
 * vaqtinchalik holat — qayta uriniladi (`CAMERA_WRONG_PORT` dan farqli, yakuniy xato emas).
 */
export const STREAM_REPLY_ERROR_CODE = 'CAMERA_STREAM_REPLY';
/** Terminal band bo‘lsa vazifa shuncha kutib qayta uriniladi (urinish hisoblanmaydi). */
const BUSY_DELAY_MS = 15_000;
/** Ko‘pi bilan shuncha marta (≈10 daqiqa); undan keyin haqiqiy xato. */
const MAX_BUSY_RETRIES = 40;

class TerminalBusyError extends Error {
  constructor() {
    super('TERMINAL_BUSY');
  }
}

const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 20;
interface PersonSyncQueueJob {
  terminalId: number;
  personId?: number;
  requestedByUserId?: number;
  /** Avto-yuklash (yangi shaxs): foydalanuvchi so'ramagan, tizim o'zi yaratgan paket. */
  auto?: boolean;
  historyItemId?: string;
  clearRunId?: string;
  /** Terminal band bo‘lgani uchun necha marta kechiktirilgan. */
  busyRetries?: number;
}

interface CheckRecordInput {
  terminalId: number;
  jobId: string | null;
  status: TerminalPersonSyncCheckStatus;
  durationMs: number;
  databaseTeachers?: number | null;
  terminalUsers?: number | null;
  missingCount?: number | null;
  invalidPnfl?: number | null;
  errorCode?: string | null;
}

@Processor(PERSON_SYNC_QUEUE, {
  concurrency: DEFAULT_CONCURRENCY,
})
export class PersonSyncProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private concurrencyTimer: NodeJS.Timeout | null = null;
  private readonly logger = new Logger(PersonSyncProcessor.name);

  constructor(
    private readonly personSyncService: PersonSyncService,

    private readonly faceAiSync: FaceAiSyncService,

    @InjectRepository(TerminalPersonSyncCheck)
    private readonly checksRepository: Repository<TerminalPersonSyncCheck>,

    @InjectRepository(Terminal)
    private readonly terminalsRepository: Repository<Terminal>,
    private readonly terminalLock: PersonSyncTerminalLockService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,

    private readonly history: PersonSyncHistoryService,

    private readonly dispatcher: PersonSyncDispatcherService,

    private readonly clearHistory: TerminalClearHistoryService,

    private readonly configService: ConfigService,

    private readonly settings: SettingsService,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    // Qiymat Tizim sozlamalaridan (bazada bo‘lmasa — .env PERSON_SYNC_CONCURRENCY yoki 3).
    this.worker.concurrency = this.readConcurrency();

    this.logger.log(
      `PersonSync Worker ishga tushdi. Concurrency: ${this.worker.concurrency}`,
    );

    // Sozlama o‘zgarsa, qayta ishga tushirmasdan 20 soniyada kuchga kiradi.
    this.concurrencyTimer = setInterval(() => {
      const next = this.readConcurrency();

      if (next !== this.worker.concurrency) {
        this.worker.concurrency = next;
        this.logger.log(`PersonSync Concurrency o‘zgardi: ${next}`);
      }
    }, 20_000);
    this.concurrencyTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.concurrencyTimer) clearInterval(this.concurrencyTimer);
  }

  private readConcurrency(): number {
    const value = this.settings.getInt('personSyncConcurrency');

    return Number.isInteger(value) && value >= 1 && value <= MAX_CONCURRENCY
      ? value
      : DEFAULT_CONCURRENCY;
  }

  async process(
    job: Job<PersonSyncQueueJob>,
    token?: string,
  ): Promise<unknown> {
    if (
      !job.data ||
      !Number.isInteger(job.data.terminalId) ||
      job.data.terminalId <= 0
    ) {
      throw new Error('Terminal ID noto‘g‘ri');
    }

    switch (job.name) {
      case PERSON_SYNC_JOB.CHECK_TERMINAL: {
        const terminalId = job.data.terminalId;

        if (await this.isFaceAi(terminalId)) {
          return { terminalId, skipped: true, reason: 'FACEAI_NOT_SUPPORTED' };
        }

        const locked = await this.terminalLock.run(terminalId, (assertOwned) =>
          this.processTerminalCheck(job, assertOwned),
        );

        if (!locked.acquired) {
          this.logger.warn(
            `PersonSync SKIPPED: terminal=${terminalId}, ` +
              `reason=CHECK_ALREADY_RUNNING`,
          );

          // Redis job completed bo‘ladi, lekin
          // monitoringga SUCCESS yozilmaydi.
          return {
            terminalId,
            skipped: true,
            reason: 'CHECK_ALREADY_RUNNING',
          };
        }

        return locked.result;
      }

      case PERSON_SYNC_JOB.SYNC_PERSON: {
        const terminalId = job.data.terminalId;
        const personId = job.data.personId;
        const requestedBy = job.data.requestedByUserId;
        const historyItemId = job.data.historyItemId;
        const auto = job.data.auto === true;

        if (
          typeof personId !== 'number' ||
          !Number.isInteger(personId) ||
          personId <= 0 ||
          (!auto &&
            (typeof requestedBy !== 'number' ||
              !Number.isInteger(requestedBy) ||
              requestedBy <= 0))
        ) {
          throw new UnrecoverableError(
            'SYNC_PERSON uchun personId va requestedByUserId kerak',
          );
        }

        // To‘xtatilgan topshiriqning navbatda qolgan vazifasi ishlamasdan o‘tkaziladi.
        if (historyItemId && (await this.history.isCancelled(historyItemId))) {
          return { cancelled: true, terminalId, personId };
        }

        // Eski, tarixsiz joblar ham ishlashda davom etadi.
        if (historyItemId) {
          await this.history.markRunning(historyItemId, job.attemptsMade + 1);
        }

        try {
          return await this.processSyncPerson(
            job,
            terminalId,
            personId,
            auto ? null : (requestedBy as number),
            historyItemId,
          );
        } catch (error: unknown) {
          if (error instanceof TerminalBusyError) {
            await this.delayWhileBusy(job, token);
          }

          throw error;
        } finally {
          // Yozuv yakunlangan bo‘lsa, shu terminalning keyingi
          // shaxsini 5 soniya kutmasdan darhol navbatga qo‘yamiz.
          if (historyItemId) {
            this.dispatcher.kick();
          }
        }
      }

      case PERSON_SYNC_JOB.CLEAR_TERMINAL: {
        const terminalId = job.data.terminalId;
        const runId = job.data.clearRunId;

        if (await this.isFaceAi(terminalId)) {
          throw new UnrecoverableError('CLEAR_NOT_SUPPORTED');
        }

        if (runId) {
          await this.clearHistory.markRunning(runId);
        }

        const locked = await this.terminalLock.run(terminalId, (assertOwned) =>
          this.personSyncService.clearTerminalPersons(terminalId, assertOwned),
        );

        // Xato bo‘lsa, tarixni onFailed() yangilaydi.
        if (!locked.acquired) {
          throw new UnrecoverableError('TERMINAL_BUSY');
        }

        if (runId && locked.result) {
          await this.clearHistory.markFinished(runId, locked.result);
        }

        this.logger.warn(
          `Terminal ${terminalId} xotirasi tozalandi ` +
            `(foydalanuvchi #${job.data.requestedByUserId ?? '?'}): ` +
            JSON.stringify(locked.result),
        );

        return locked.result;
      }

      default:
        throw new Error('Noma’lum PersonSync vazifasi');
    }
  }

  /**
   * Terminal band (boshqa sinxronlash/tekshiruv qulfi ushlab turibdi): vazifani BullMQ kechiktirishiga topshiramiz.
   * `DelayedError` urinishlar sonini oshirmaydi va xato sifatida hisoblanmaydi.
   */
  private async delayWhileBusy(
    job: Job<PersonSyncQueueJob>,
    token: string | undefined,
  ): Promise<void> {
    const retries = Number(job.data.busyRetries ?? 0);

    if (!token || retries >= MAX_BUSY_RETRIES) {
      return; // haqiqiy xato sifatida yiqiladi
    }

    await job.updateData({ ...job.data, busyRetries: retries + 1 });
    await job.moveToDelayed(Date.now() + BUSY_DELAY_MS, token);

    throw new DelayedError();
  }

  private async processSyncPerson(
    job: Job<PersonSyncQueueJob>,
    terminalId: number,
    personId: number,
    requestedBy: number | null,
    historyItemId: string | undefined,
  ): Promise<unknown> {
    try {
      // Avto-yuklash (requestedBy === null): global o'chirgich yoki terminal tumbleri
      // o'chirilgan bo'lsa, navbatda turgan yozuv ham hech narsa yozmaydi.
      if (requestedBy === null) {
        const disabled = await this.autoSyncDisabledReason(terminalId);

        if (disabled) {
          if (historyItemId) {
            await this.history.markFinished(
              historyItemId,
              PersonSyncBatchItemStatus.SKIPPED,
              disabled,
            );
          }

          return { terminalId, personId, skipped: true, reason: disabled };
        }
      }

      const actor =
        requestedBy === null
          ? this.systemActor()
          : await this.loadSyncActor(requestedBy);

      // FaceAI kamerasi: Hikvision (ISAPI) emas, kameraning HTTP interfeysi orqali.
      const brandRow = await this.terminalsRepository.findOne({
        where: { id: terminalId },
        select: { id: true, brand: true },
      });
      if (brandRow?.brand === TerminalBrand.FACEAI) {
        return await this.processFaceAiPerson(
          terminalId,
          personId,
          historyItemId,
        );
      }

      const locked = await this.terminalLock.run(terminalId, () =>
        this.personSyncService.syncPerson(terminalId, personId, actor),
      );

      if (!locked.acquired) {
        throw new TerminalBusyError();
      }

      const result = locked.result as {
        action?: string;
        status?: string;
        reason?: string;
      };

      if (result.action === 'BLOCKED' || result.action === 'MANUAL_REVIEW') {
        if (historyItemId) {
          await this.history.markFinished(
            historyItemId,
            PersonSyncBatchItemStatus.SKIPPED,
            result.reason?.slice(0, 100) ?? null,
          );
        }

        return result;
      }

      if (result.status !== 'VERIFIED') {
        if (historyItemId) {
          await this.history.markFinished(
            historyItemId,
            PersonSyncBatchItemStatus.UNCERTAIN,
            'NOT_VERIFIED',
          );
        }

        return result;
      }

      if (historyItemId) {
        await this.history.markFinished(
          historyItemId,
          PersonSyncBatchItemStatus.SUCCESS,
        );
      }

      return result;
    } catch (error: unknown) {
      // Terminal vaqtincha band: urinish sarflanmaydi, tarix «xato» deb belgilanmaydi (qayta uriniladi).
      if (
        error instanceof TerminalBusyError &&
        Number(job.data.busyRetries ?? 0) < MAX_BUSY_RETRIES
      ) {
        throw error;
      }

      const message = error instanceof Error ? error.message : String(error);

      const errorCode = this.getSyncErrorCode(error);

      const uncertain =
        errorCode === 'SYNC_RESULT_UNCERTAIN' ||
        errorCode === 'SYNC_RECONCILIATION_REQUIRED';

      if (historyItemId && uncertain) {
        await this.history.markFinished(
          historyItemId,
          PersonSyncBatchItemStatus.UNCERTAIN,
          'SYNC_RECONCILIATION_REQUIRED',
        );

        // Qurilmaga yozilgan bo‘lishi mumkin.
        // Avtomatik qayta yubormaymiz.
        throw new UnrecoverableError(
          'Sinxronlash natijasi noaniq. Qo‘lda tekshirish kerak',
        );
      }

      // Terminalda kamera API porti noto‘g‘ri: qayta urinish (3 marta, 15–30 s kutib) foydasiz — port tuzatilmaguncha
      // har safar shunday bo‘ladi. Darhol yakuniy xato; xabarda manzil va port ko‘rsatilgan.
      const permanent =
        error instanceof UnrecoverableError ||
        errorCode === WRONG_PORT_ERROR_CODE;

      const maxAttempts = Number(job.opts.attempts ?? 1);
      const isFinalAttempt = permanent || job.attemptsMade + 1 >= maxAttempts;

      if (historyItemId && isFinalAttempt) {
        await this.history.markFinished(
          historyItemId,
          PersonSyncBatchItemStatus.FAILED,
          errorCode,
        );
      }

      throw permanent && !(error instanceof UnrecoverableError)
        ? new UnrecoverableError(message)
        : error;
    }
  }

  private async isFaceAi(terminalId: number): Promise<boolean> {
    const row = await this.terminalsRepository.findOne({
      where: { id: terminalId },
      select: { id: true, brand: true },
    });
    return row?.brand === TerminalBrand.FACEAI;
  }

  private async processFaceAiPerson(
    terminalId: number,
    personId: number,
    historyItemId: string | undefined,
  ): Promise<unknown> {
    const locked = await this.terminalLock.run(terminalId, () =>
      this.faceAiSync.syncPerson(terminalId, personId),
    );

    if (!locked.acquired) {
      throw new TerminalBusyError();
    }

    const outcome = locked.result as 'SYNCED' | 'NO_PHOTO';

    if (historyItemId) {
      await this.history.markFinished(
        historyItemId,
        outcome === 'SYNCED'
          ? PersonSyncBatchItemStatus.SUCCESS
          : PersonSyncBatchItemStatus.SKIPPED,
        outcome === 'NO_PHOTO' ? 'NO_PHOTO' : undefined,
      );
    }

    return { terminalId, personId, brand: 'FACEAI', outcome };
  }

  private getSyncErrorCode(error: unknown): string {
    if (error instanceof HttpException) {
      const response = error.getResponse();

      if (
        response !== null &&
        typeof response === 'object' &&
        'code' in response &&
        typeof response.code === 'string'
      ) {
        return response.code;
      }
    }

    if (error instanceof FaceAiWrongPortError) {
      return WRONG_PORT_ERROR_CODE;
    }

    if (error instanceof FaceAiStreamReplyError) {
      return STREAM_REPLY_ERROR_CODE;
    }

    const message = error instanceof Error ? error.message : String(error);

    if (message.includes('TERMINAL_BUSY')) {
      return 'TERMINAL_BUSY';
    }

    if (/timeout|ETIMEDOUT|ECONNABORTED/i.test(message)) {
      return 'TIMEOUT';
    }

    if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/i.test(message)) {
      return 'CONNECTION_ERROR';
    }

    return 'SYNC_FAILED';
  }

  /**
   * Avto-yuklash hozir ham ruxsat etilganmi: `null` — ruxsat bor, aks holda sabab kodi.
   * (Yozuv yaratilgandan keyin tumbler o'chirilgan yoki terminal nofaol bo'lib qolishi mumkin.)
   */
  private async autoSyncDisabledReason(
    terminalId: number,
  ): Promise<string | null> {
    if (!this.settings.getBool('autoPersonSyncEnabled')) {
      return 'AUTO_DISABLED';
    }

    const terminal = await this.terminalsRepository.findOne({
      where: { id: terminalId },
      select: {
        id: true,
        isActive: true,
        archivedAt: true,
        autoPersonSync: true,
      },
    });

    if (
      !terminal ||
      !terminal.autoPersonSync ||
      !terminal.isActive ||
      terminal.archivedAt
    ) {
      return 'AUTO_DISABLED';
    }

    return null;
  }

  /**
   * Avto-yuklash uchun tizim «foydalanuvchisi». U faqat rol tekshiruvlaridan
   * o'tish uchun kerak: bazaga yozilmaydi va hech qaysi akkauntga mos kelmaydi.
   */
  private systemActor(): AuthenticatedUser {
    return {
      id: 0,
      login: 'system.auto-sync',
      firstName: 'Tizim',
      lastName: 'Avto-yuklash',
      middleName: null,
      role: UserRole.SUPER_ADMIN,
      regionId: null,
      districtId: null,
      schoolId: null,
      photoUrl: null,
    };
  }

  /** Vazifani yuborgan foydalanuvchi hali ham faol SUPER_ADMIN bo'lishi shart. */
  private async loadSyncActor(userId: number): Promise<AuthenticatedUser> {
    const user = await this.usersRepository.findOneBy({ id: userId });

    if (!user || !user.isActive || user.role !== UserRole.SUPER_ADMIN) {
      throw new UnrecoverableError(
        'Vazifani yuborgan foydalanuvchi endi faol SUPER_ADMIN emas',
      );
    }

    return {
      id: user.id,
      login: user.login,
      firstName: user.firstName,
      lastName: user.lastName,
      middleName: user.middleName,
      role: user.role,
      regionId: user.regionId,
      districtId: user.districtId,
      schoolId: user.schoolId,
      photoUrl: null,
    };
  }

  private async processTerminalCheck(
    job: Job<PersonSyncQueueJob>,
    assertOwned: () => Promise<void>,
  ): Promise<unknown> {
    const terminalId = job.data.terminalId;
    const startedAt = Date.now();
    const jobId = job.id ? String(job.id) : null;

    this.logger.log(
      `PersonSync START: terminal=${terminalId}, ` +
        `jobId=${jobId ?? '-'}, pid=${process.pid}`,
    );

    let result: Awaited<
      ReturnType<PersonSyncService['scanMissingTeachersForQueue']>
    >;

    try {
      result =
        await this.personSyncService.scanMissingTeachersForQueue(terminalId);
    } catch (error: unknown) {
      // Terminalni tekshirish tugadi.
      // MySQL'ga SUCCESS yozishdan avval
      // lock hali bizga tegishli ekanini tekshiramiz.
      await assertOwned();
      const durationMs = Date.now() - startedAt;
      const errorCode = this.classifyError(error);

      // Monitoringga yozishdagi xato asl
      // terminal xatosini almashtirmasligi kerak.
      try {
        await this.saveCheck({
          terminalId,
          jobId,
          status:
            errorCode === 'TIMEOUT'
              ? TerminalPersonSyncCheckStatus.TIMEOUT
              : TerminalPersonSyncCheckStatus.ERROR,
          durationMs,
          errorCode,
        });
      } catch (databaseError: unknown) {
        this.logger.error(
          `Monitoringni MySQL'ga yozib bo‘lmadi: ` +
            `terminal=${terminalId}, ` +
            `error=${
              databaseError instanceof Error
                ? databaseError.message
                : String(databaseError)
            }`,
        );
      }

      this.logger.warn(
        `PersonSync FAILED: terminal=${terminalId}, ` +
          `durationMs=${durationMs}, ` +
          `errorCode=${errorCode}`,
      );

      // BullMQ bu vazifani failed deb qayd etadi.
      throw error;
    }

    const durationMs = Date.now() - startedAt;

    // Terminal o‘rtada nofaol bo‘lib qolgan
    // bo‘lsa, uni SUCCESS deb hisoblamaymiz.
    const status = result.skipped
      ? TerminalPersonSyncCheckStatus.ERROR
      : TerminalPersonSyncCheckStatus.SUCCESS;

    await this.saveCheck({
      terminalId,
      jobId,
      status,
      durationMs,
      databaseTeachers: result.skipped ? null : result.databaseTeachers,
      terminalUsers: result.skipped ? null : result.terminalUsers,
      missingCount: result.skipped ? null : result.missingCount,
      invalidPnfl: result.skipped ? null : (result.invalidPnfl ?? 0),
      errorCode: result.skipped ? (result.reason ?? 'TERMINAL_SKIPPED') : null,
    });

    this.logger.log(
      `PersonSync FINISHED: terminal=${terminalId}, ` +
        `status=${status}, ` +
        `durationMs=${durationMs}, ` +
        `missing=${result.missingCount}`,
    );

    return result;
  }

  private async saveCheck(input: CheckRecordInput): Promise<void> {
    const terminal = await this.terminalsRepository.findOne({
      where: {
        id: input.terminalId,
      },
      select: {
        id: true,
        schoolId: true,
      },
    });

    if (!terminal) {
      throw new Error(`Terminal ${input.terminalId} topilmadi`);
    }

    const record = this.checksRepository.create({
      terminalId: input.terminalId,
      schoolId: terminal.schoolId,
      status: input.status,
      jobId: input.jobId,
      durationMs: input.durationMs,
      databaseTeachers: input.databaseTeachers ?? null,
      terminalUsers: input.terminalUsers ?? null,
      missingCount: input.missingCount ?? null,
      invalidPnfl: input.invalidPnfl ?? null,
      errorCode: input.errorCode ?? null,
      checkedAt: new Date(),
    });

    await this.checksRepository.save(record);
  }

  private classifyError(error: unknown): string {
    const value = error instanceof Error ? error.message : String(error);

    if (/timeout|ECONNABORTED|ETIMEDOUT/i.test(value)) {
      return 'TIMEOUT';
    }

    if (/ECONNREFUSED/i.test(value)) {
      return 'CONNECTION_REFUSED';
    }

    if (/EHOSTUNREACH|ENETUNREACH/i.test(value)) {
      return 'NETWORK_UNREACHABLE';
    }

    if (/HTTP 401|HTTP 403|Digest/i.test(value)) {
      return 'AUTH_ERROR';
    }

    return 'UNKNOWN_ERROR';
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PersonSyncQueueJob> | undefined, error: Error): void {
    this.logger.warn(
      `PersonSync job failed: ` +
        `terminal=${job?.data?.terminalId ?? '?'}, ` +
        `jobId=${job?.id ?? '?'}, ` +
        `error=${error.message}`,
    );

    // Tozalash vazifasi xato bilan tugasa (worker qotib qolganda ham)
    // tarixdagi yozuv "Navbatda/Tozalanmoqda"da osilib qolmasin.
    const runId = job?.data?.clearRunId;

    if (job?.name === PERSON_SYNC_JOB.CLEAR_TERMINAL && runId) {
      void this.clearHistory
        .markFailed(runId, this.clearErrorCode(error), error.message)
        .catch((caught: unknown) => {
          this.logger.error(
            `Tozalash tarixini yangilab bo‘lmadi: ${
              caught instanceof Error ? caught.message : String(caught)
            }`,
          );
        });
    }
  }

  private clearErrorCode(error: Error): string {
    const known =
      /^(TERMINAL_BUSY|DEVICE_AUTH_FAILED|CLEAR_NOT_SUPPORTED|CLEAR_TIMEOUT|CLEAR_FAILED|CLEAR_REJECTED|PERSON_SYNC_LOCK_LOST)/.exec(
        error.message,
      );

    return known ? known[1] : this.getSyncErrorCode(error);
  }

  @OnWorkerEvent('error')
  onError(): void {
    this.logger.error('PersonSync worker xatosi. Redis ulanishini tekshiring');
  }
}
