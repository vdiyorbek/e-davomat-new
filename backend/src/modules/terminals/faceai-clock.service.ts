import { ConflictException, Injectable } from '@nestjs/common';

import {
  classifyDrift,
  describeDrift,
  eventsWouldBeRejected,
  LARGE_DRIFT_MS,
  offsetLikeMinutes,
  SYNC_TOLERANCE_MS,
  VERIFY_TOLERANCE_MS,
  type CameraEpochUnit,
  type ClockStatus,
} from './faceai-clock.rules';
import { withCameraErrors } from './faceai-http-errors';
import { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiService, type FaceAiClock } from './faceai.service';
import type { Terminal } from './terminal.entity';

/** Yozgandan keyin kamera soatni darrov qo‘llamasa, qayta o‘qishdan oldin kutiladigan vaqt. */
const VERIFY_RETRY_DELAY_MS = 700;

type ClockTarget = Pick<Terminal, 'id' | 'name' | 'host' | 'port'>;

export interface FaceAiClockReading {
  terminalId: number;
  terminalName: string;
  /** Kamera soati (ISO, UTC). */
  cameraTime: string;
  /** Solishtirish paytidagi server soati (ISO, UTC). */
  serverTime: string;
  roundTripMs: number;
  /** Kamera − server, soniyada; musbat — kamera oldinda. */
  driftSeconds: number;
  status: ClockStatus;
  /** Farq butun soatga o‘xshasa (daqiqada, ishorasi bilan): odatda vaqt zonasi farqi alomati. */
  offsetLikeMinutes: number | null;
  /** Kamera oldinda va voqealari push qabul qiluvchida «kelajak vaqti» sifatida rad etiladi. */
  eventsRejected: boolean;
  /** Kamera yuborgan xom qiymat va uning birligi (tashxis uchun). */
  raw: string;
  unit: CameraEpochUnit;
}

export interface FaceAiClockSyncResult {
  terminalId: number;
  /** `in_sync` — yozilmadi (farq kichik); `synced` — yozildi va tasdiqlandi; `unverified` — yozildi, tasdiqlanmadi. */
  outcome: 'in_sync' | 'synced' | 'unverified';
  before: FaceAiClockReading;
  /** Yozgandan keyingi holat; qayta o‘qib bo‘lmagan bo‘lsa — `null`. */
  after: FaceAiClockReading | null;
  message: string;
}

/** Ommaviy sinxronlash qatori (Hikvision bilan bir xil ko‘rinish). */
export interface FaceAiBulkClockItem {
  id: number;
  name: string;
  ok: boolean;
  message: string;
  beforeSeconds: number | null;
}

/** Farq katta: avtomatik yozilmaydi, bosh administrator aniq tasdiqlashi kerak. */
export class LargeClockDriftException extends ConflictException {
  constructor(
    readonly driftSeconds: number,
    readonly offsetLikeMinutes: number | null,
  ) {
    super({
      code: 'LARGE_DRIFT',
      message:
        `Kamera soati serverdan ${describeDrift(driftSeconds)}. ` +
        (offsetLikeMinutes === null
          ? 'Soatni baribir o‘rnatish uchun tasdiqlang.'
          : 'Farq butun soatga teng: bu vaqt zonasi/format farqi bo‘lishi mumkin. ' +
            'Kamera ekranidagi soat to‘g‘ri bo‘lsa, sinxronlamang.'),
      driftSeconds,
      offsetLikeMinutes,
    });
  }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * FaceAI kamerasi soatini server soati bilan solishtirish va sinxronlash. Voqealar vaqti kamera soatidan
 * olinadi, shuning uchun noto‘g‘ri soat davomatni buzadi (kamera 5 daqiqadan ko‘p oldinda bo‘lsa, voqealar rad etiladi).
 */
@Injectable()
export class FaceAiClockService {
  constructor(
    private readonly faceAi: FaceAiService,
    private readonly faceAiSync: FaceAiSyncService,
  ) {}

  private reading(
    terminal: ClockTarget,
    clock: FaceAiClock,
  ): FaceAiClockReading {
    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      cameraTime: new Date(clock.cameraMs).toISOString(),
      serverTime: new Date(clock.serverMs).toISOString(),
      roundTripMs: clock.roundTripMs,
      driftSeconds: Math.round(clock.driftMs / 1000),
      status: classifyDrift(clock.driftMs),
      offsetLikeMinutes: offsetLikeMinutes(clock.driftMs),
      eventsRejected: eventsWouldBeRejected(clock.driftMs),
      raw: clock.raw,
      unit: clock.unit,
    };
  }

  /** Faqat o‘qiydi: kamera soati va server soati farqi. */
  async readTerminal(terminal: ClockTarget): Promise<FaceAiClockReading> {
    return this.reading(terminal, await this.faceAi.getClock(terminal));
  }

  async read(terminalId: number): Promise<FaceAiClockReading> {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);
    return withCameraErrors(() => this.readTerminal(terminal));
  }

  /**
   * Soatni server bilan moslaydi: avval o‘qiydi, farq kichik bo‘lsa yozmaydi, katta bo‘lsa (≥10 daqiqa)
   * `acceptLargeDrift` bo‘lmasa `LARGE_DRIFT` (409) bilan to‘xtaydi, yozgandan keyin qayta o‘qib tekshiradi.
   */
  async syncTerminal(
    terminal: ClockTarget,
    options: { acceptLargeDrift?: boolean } = {},
  ): Promise<FaceAiClockSyncResult> {
    const beforeClock = await this.faceAi.getClock(terminal);
    const before = this.reading(terminal, beforeClock);

    if (Math.abs(beforeClock.driftMs) <= SYNC_TOLERANCE_MS) {
      return {
        terminalId: terminal.id,
        outcome: 'in_sync',
        before,
        after: before,
        message: `Soat aniq (farq ${describeDrift(before.driftSeconds)}): o‘zgartirish kerak emas`,
      };
    }

    if (
      Math.abs(beforeClock.driftMs) > LARGE_DRIFT_MS &&
      !options.acceptLargeDrift
    ) {
      throw new LargeClockDriftException(
        before.driftSeconds,
        before.offsetLikeMinutes,
      );
    }

    // Vaqt aynan yuborilayotganda olinadi.
    await this.faceAi.setClock(terminal, Date.now());

    let after: FaceAiClockReading | null = null;
    let readBackError: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await sleep(VERIFY_RETRY_DELAY_MS);
      try {
        const clock = await this.faceAi.getClock(terminal);
        after = this.reading(terminal, clock);
        readBackError = null;
        if (Math.abs(clock.driftMs) <= VERIFY_TOLERANCE_MS) break;
      } catch (error: unknown) {
        readBackError =
          error instanceof Error ? error.message : 'Noma’lum xatolik';
      }
    }

    const verified =
      after !== null &&
      Math.abs(after.driftSeconds * 1000) <= VERIFY_TOLERANCE_MS;
    if (verified) {
      return {
        terminalId: terminal.id,
        outcome: 'synced',
        before,
        after,
        message:
          `Kamera soati server bilan moslashtirildi (avval ${describeDrift(before.driftSeconds)}). ` +
          (before.offsetLikeMinutes === null
            ? ''
            : 'Kamera ekranidagi soatni tekshiring.'),
      };
    }
    return {
      terminalId: terminal.id,
      outcome: 'unverified',
      before,
      after,
      message: after
        ? `Buyruq qabul qilindi, lekin soat mos kelmadi (hozir ${describeDrift(after.driftSeconds)}). Kamera ekranidagi soatni tekshiring.`
        : `Buyruq yuborildi, lekin soatni qayta o‘qib bo‘lmadi${readBackError ? `: ${readBackError}` : ''}`,
    };
  }

  async sync(
    terminalId: number,
    options: { acceptLargeDrift?: boolean } = {},
  ): Promise<FaceAiClockSyncResult> {
    const terminal = await this.faceAiSync.faceAiTerminal(terminalId);
    return withCameraErrors(() => this.syncTerminal(terminal, options));
  }

  /**
   * Ommaviy sinxronlash: kameralar ketma-ket ishlanadi, katta farqlilari yozilmaydi. Biror kameraga yozilgan vaqt
   * qayta o‘qilganda mos kelmasa (buyruq formati bu proshivkada boshqacha bo‘lishi mumkin), qolganlariga yozish to‘xtatiladi.
   */
  async syncMany(terminals: ClockTarget[]): Promise<FaceAiBulkClockItem[]> {
    const items: FaceAiBulkClockItem[] = [];
    let halted = false;

    for (const terminal of terminals) {
      const base = { id: terminal.id, name: terminal.name };
      if (halted) {
        items.push({
          ...base,
          ok: false,
          message:
            'O‘tkazib yuborildi: oldingi kamerada yozilgan vaqt tasdiqlanmadi. Avval o‘sha kamerani tekshiring',
          beforeSeconds: null,
        });
        continue;
      }
      try {
        const result = await this.syncTerminal(terminal);
        if (result.outcome === 'unverified') halted = true;
        items.push({
          ...base,
          ok: result.outcome !== 'unverified',
          message: result.message,
          beforeSeconds: result.before.driftSeconds,
        });
      } catch (error: unknown) {
        if (error instanceof LargeClockDriftException) {
          items.push({
            ...base,
            ok: false,
            message: `Farq katta (${describeDrift(error.driftSeconds)}): kamera sahifasidan tekshirib, qo‘lda sinxronlang`,
            beforeSeconds: error.driftSeconds,
          });
        } else {
          items.push({
            ...base,
            ok: false,
            message:
              error instanceof Error
                ? error.message.slice(0, 300)
                : 'Noma’lum xato',
            beforeSeconds: null,
          });
        }
      }
    }
    return items;
  }
}
