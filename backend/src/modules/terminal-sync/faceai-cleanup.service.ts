import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { SchoolMembership } from '../school-memberships/school-membership.entity';
import { FaceAiSyncService } from '../terminals/faceai-sync.service';
import {
  FaceAiService,
  pnflFromCameraFaceId,
  type FaceAiCameraPerson,
  type FaceAiDeleteOutcome,
} from '../terminals/faceai.service';
import type { Terminal } from '../terminals/terminal.entity';
import {
  PersonSyncBatch,
  PersonSyncBatchStatus,
} from './person-sync-batch.entity';
import { PersonSyncBatchItem } from './person-sync-batch-item.entity';
import { PersonSyncTerminalLockService } from './person-sync-terminal-lock.service';

/** Qaysi yozuvlar o‘chiriladi. */
export type FaceAiDeleteScope = 'STALE' | 'UNKNOWN' | 'ALL' | 'ONE';

export const FACEAI_DELETE_CONFIRM = 'DELETE_FACEAI_PERSONS';

const SAMPLE_SIZE = 20;
const MAX_REPORTED_FAILURES = 20;

export interface FaceAiCleanupSample {
  /** Kameradagi ID. */
  faceId: string;
  /** Tizim formatidagi ID bo‘lsa — PNFL. */
  pnfl: string | null;
  name: string | null;
}

export interface FaceAiCameraScan {
  terminalId: number;
  scannedAt: string;
  /** Kamera o‘zi hisoblagan jami. */
  cameraTotal: number;
  /** Shundan nechtasi ro‘yxat sifatida o‘qib chiqildi. */
  listed: number;
  /** Hammasi o‘qildimi (aks holda sonlar to‘liq emas). */
  complete: boolean;
  /** Maktabdagi faol shaxslar (PNFL bo‘yicha). */
  schoolPersons: number;
  /** Kamerada bor va maktab ro‘yxatida ham bor. */
  matched: number;
  /** Tizim yuklagan formatda, lekin maktab ro‘yxatida yo‘q (ketgan/ko‘chgan). */
  stale: number;
  /** Tizim formatiga mos kelmaydigan yozuvlar (kameraning o‘zida qo‘shilgan bo‘lishi mumkin). */
  unknown: number;
  staleSample: FaceAiCleanupSample[];
  unknownSample: FaceAiCleanupSample[];
}

export interface FaceAiDeleteInput {
  scope: FaceAiDeleteScope;
  /** `ONE` uchun: 14 xonali PNFL. */
  pnfl?: string;
  /** `STALE`/`UNKNOWN`/`ALL` uchun: foydalanuvchi ko‘rgan son (eskirgan natijani rad etish uchun). */
  expectedCount?: number;
}

export interface FaceAiDeleteResult {
  terminalId: number;
  scope: FaceAiDeleteScope;
  /** O‘chirish so‘ralgan yozuvlar soni. */
  requested: number;
  /** Kamera «o‘chirildi» deb tasdiqlaganlari. */
  deleted: number;
  failed: number;
  failures: Array<{ faceId: string; message: string }>;
  /** Kameradagi jami shaxslar: oldin / keyin (o‘qib bo‘lmasa — null). */
  before: number | null;
  after: number | null;
  /** Haqiqatda kamaygani (before − after). */
  removed: number | null;
}

interface Classified {
  scan: FaceAiCameraScan;
  staleIds: string[];
  unknownIds: string[];
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : 'Noma’lum xatolik';

/**
 * FaceAI kamerasidagi shaxslarni boshqarish: kamera ro‘yxatini maktab ro‘yxati bilan solishtirish va
 * keraksizlarini o‘chirish. Maktab ro‘yxatidagi shaxslarga `STALE`/`UNKNOWN` rejimlari tegmaydi.
 */
@Injectable()
export class FaceAiCleanupService {
  private readonly logger = new Logger(FaceAiCleanupService.name);

  constructor(
    @InjectRepository(SchoolMembership)
    private readonly memberships: Repository<SchoolMembership>,
    @InjectRepository(PersonSyncBatch)
    private readonly batches: Repository<PersonSyncBatch>,
    private readonly faceAiSync: FaceAiSyncService,
    private readonly faceAi: FaceAiService,
    private readonly lock: PersonSyncTerminalLockService,
  ) {}

  /** Maktabning faol (tugamagan) a’zolari PNFL'lari. */
  private async schoolPnfls(schoolId: number): Promise<Set<string>> {
    const rows = await this.memberships
      .createQueryBuilder('m')
      .innerJoin('m.person', 'p')
      .select('DISTINCT p.pnfl', 'pnfl')
      .where('m.schoolId = :schoolId', { schoolId })
      .andWhere('(m.endDate IS NULL OR m.endDate >= CURDATE())')
      .andWhere('p.deletedAt IS NULL')
      .getRawMany<{ pnfl: string }>();
    return new Set(rows.map((row) => String(row.pnfl)));
  }

  /** Kamera yozuvlarini uch guruhga ajratadi: ro‘yxatda bor / ro‘yxatda yo‘q / tizim formatida emas. */
  private async classify(terminal: Terminal): Promise<Classified> {
    const [school, listing] = await Promise.all([
      this.schoolPnfls(terminal.schoolId),
      this.faceAi.listPersons(terminal),
    ]);

    let matched = 0;
    const stale: FaceAiCameraPerson[] = [];
    const unknown: FaceAiCameraPerson[] = [];
    for (const person of listing.persons) {
      const pnfl = pnflFromCameraFaceId(person.faceId);
      if (pnfl === null) unknown.push(person);
      else if (school.has(pnfl)) matched++;
      else stale.push(person);
    }

    const sample = (people: FaceAiCameraPerson[]): FaceAiCleanupSample[] =>
      people.slice(0, SAMPLE_SIZE).map((person) => ({
        faceId: person.faceId,
        pnfl: pnflFromCameraFaceId(person.faceId),
        name: person.name,
      }));

    return {
      scan: {
        terminalId: terminal.id,
        scannedAt: new Date().toISOString(),
        cameraTotal: listing.total,
        listed: listing.persons.length,
        complete: listing.complete,
        schoolPersons: school.size,
        matched,
        stale: stale.length,
        unknown: unknown.length,
        staleSample: sample(stale),
        unknownSample: sample(unknown),
      },
      staleIds: stale.map((person) => person.faceId),
      unknownIds: unknown.map((person) => person.faceId),
    };
  }

  /** Faqat o‘qiydi: kameradagilarni maktab ro‘yxati bilan solishtirib, nimani o‘chirish mumkinligini ko‘rsatadi. */
  async scan(terminalId: number): Promise<FaceAiCameraScan> {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);
    try {
      return (await this.classify(terminal)).scan;
    } catch (error: unknown) {
      throw this.cameraError(error);
    }
  }

  /** Terminal uchun yuklash topshirig‘i ketayotgan bo‘lsa, o‘chirishga yo‘l qo‘ymaydi. */
  private async assertNoActiveBatch(terminalId: number): Promise<void> {
    const active = await this.batches
      .createQueryBuilder('batch')
      .innerJoin(PersonSyncBatchItem, 'item', 'item.batchId = batch.id')
      .where('item.terminalId = :terminalId', { terminalId })
      .andWhere('batch.status IN (:...statuses)', {
        statuses: [
          PersonSyncBatchStatus.QUEUING,
          PersonSyncBatchStatus.QUEUED,
          PersonSyncBatchStatus.RUNNING,
        ],
      })
      .getOne();
    if (active) {
      throw new ConflictException({
        code: 'SYNC_IN_PROGRESS',
        message: `Terminal uchun #${active.id} yuklash topshirig‘i davom etmoqda. Uni to‘xtating yoki tugashini kuting.`,
      });
    }
  }

  private cameraError(error: unknown): HttpException {
    return error instanceof HttpException
      ? error
      : new BadGatewayException(errorText(error));
  }

  private staleError(expected: number, actual: number): ConflictException {
    return new ConflictException({
      code: 'PREVIEW_STALE',
      message: `Ma’lumot o‘zgargan: ko‘rsatilgan ${expected} ta edi, hozir ${actual} ta. Qayta tekshiring.`,
      expected,
      actual,
    });
  }

  /**
   * Shaxslarni kameradan o‘chiradi. Yuklash topshirig‘i ketayotgan yoki terminal band bo‘lsa — rad etiladi.
   * `STALE`/`UNKNOWN`/`ALL` rejimlarida `expectedCount` kameradagi hozirgi holatga aynan mos kelishi shart.
   */
  async deletePersons(
    terminalId: number,
    input: FaceAiDeleteInput,
    actorId: number | null = null,
  ): Promise<FaceAiDeleteResult> {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);

    if (input.scope === 'ONE') {
      if (!/^\d{14}$/.test(input.pnfl ?? '')) {
        throw new BadRequestException(
          'PNFL 14 ta raqamdan iborat bo‘lishi kerak',
        );
      }
    } else if (!Number.isInteger(input.expectedCount)) {
      throw new BadRequestException('Ko‘rsatilgan son (expectedCount) kerak');
    }

    await this.assertNoActiveBatch(terminalId);

    const locked = await this.lock.run(terminalId, (assertOwned) =>
      this.runDelete(terminal, input, assertOwned),
    );
    if (!locked.acquired || !locked.result) {
      throw new ConflictException({
        code: 'TERMINAL_BUSY',
        message:
          'Terminal band: boshqa amal bajarilmoqda. Birozdan so‘ng qayta urinib ko‘ring.',
      });
    }

    const result = locked.result;
    this.logger.warn(
      `FaceAI terminal ${terminalId} (${terminal.name}): ${input.scope} o‘chirish ` +
        `(foydalanuvchi #${actorId ?? '?'}): so‘raldi=${result.requested}, ` +
        `o‘chdi=${result.deleted}, xato=${result.failed}, ` +
        `kamerada ${result.before ?? '?'} → ${result.after ?? '?'}`,
    );
    return result;
  }

  private async runDelete(
    terminal: Terminal,
    input: FaceAiDeleteInput,
    assertOwned: () => Promise<void>,
  ): Promise<FaceAiDeleteResult> {
    const outcome: FaceAiDeleteOutcome = { deleted: 0, failed: [] };
    let before: number | null = null;
    let requested = 0;

    try {
      before = await this.faceAi.getTotalCount(terminal);

      if (input.scope === 'ONE') {
        requested = 1;
        await this.faceAi.deletePerson(terminal, input.pnfl!);
        outcome.deleted = 1;
      } else if (input.scope === 'ALL') {
        if (input.expectedCount !== before) {
          throw this.staleError(input.expectedCount!, before);
        }
        requested = before;
        if (before > 0) {
          await this.faceAi.deleteAll(terminal);
          outcome.deleted = before;
        }
      } else {
        const classified = await this.classify(terminal);
        // Maktab ro‘yxati bo‘sh bo‘lsa (xato yoki hamma a’zolik tugagan), «ro‘yxatda yo‘q» — butun kamera bo‘lib qoladi.
        if (
          input.scope === 'STALE' &&
          classified.scan.schoolPersons === 0 &&
          classified.staleIds.length > 0
        ) {
          throw new ConflictException({
            code: 'SCHOOL_LIST_EMPTY',
            message:
              'Maktabda faol shaxs topilmadi, shuning uchun o‘chirish to‘xtatildi. Hammasini o‘chirish kerak bo‘lsa, «Hammasini o‘chirish» dan foydalaning.',
          });
        }
        const ids =
          input.scope === 'STALE' ? classified.staleIds : classified.unknownIds;
        if (input.expectedCount !== ids.length) {
          throw this.staleError(input.expectedCount!, ids.length);
        }
        requested = ids.length;
        await this.faceAi.deleteByFaceIds(terminal, ids, {
          beforeChunk: assertOwned,
          outcome,
        });
      }
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      const after = await this.faceAi.getTotalCount(terminal).catch(() => null);
      const progress =
        before !== null && after !== null && after < before
          ? ` Kameradagi shaxslar: ${before} → ${after}.`
          : '';
      throw new BadGatewayException(
        `${errorText(error)} (o‘chirish yakunlanmadi).${progress}`,
      );
    }

    const after = await this.faceAi.getTotalCount(terminal).catch(() => null);
    return {
      terminalId: terminal.id,
      scope: input.scope,
      requested,
      deleted: outcome.deleted,
      failed: outcome.failed.length,
      failures: outcome.failed.slice(0, MAX_REPORTED_FAILURES),
      before,
      after,
      removed: before !== null && after !== null ? before - after : null,
    };
  }
}
