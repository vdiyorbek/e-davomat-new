import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { PUSH_LAG_KEY_PREFIX } from '../hikvision-push/hikvision-push.types';
import { RedisService } from '../../redis/redis.service';
import { str } from './str';

type Row = Record<string, unknown>;

/** Terminaldan shuncha vaqt hech qanday signal bo‘lmasa — «javob bermayapti». */
const SIGNAL_FRESH_MS = 15 * 60_000;
/** Terminal tiklangach, to‘planib qolgan eski hodisalar kelib bo‘lishi uchun shuncha kutiladi. */
const RECOVERY_GRACE_MS = 30 * 60_000;
const HOLD_KEY = (schoolId: number) => `edavomat:parent:entry-hold:${schoolId}`;

export type EntryReason =
  'OK' | 'NO_ENTRY_TERMINAL' | 'STALE' | 'LAGGING' | 'RECOVERING';

export interface EntryHealth {
  ok: boolean;
  reason: EntryReason;
  /** Faol KIRISH terminallari soni va ulardan ishonchsizlari. */
  terminals: number;
  unreliable: number;
  /** Ishonchsiz terminal identifikatorlari (log uchun). */
  terminalIds: number[];
}

/**
 * Maktab kirish terminallarining ishonchliligi. «Kelmadi» xabari «hodisa yo‘q = kelmagan» degan
 * xulosaga tayanadi. Kirish terminali o‘chgan, tarmoqdan uzilgan yoki eski hodisalarni hali
 * yetkazib kelayotgan bo‘lsa, bu xulosa noto‘g‘ri bo‘ladi va ota-onaga yolg‘on xabar ketadi.
 */
@Injectable()
export class ParentEntryHealthService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redis: RedisService,
  ) {}

  /**
   * Maktab kirish terminallari holatini baholaydi.
   * `track = true` bo‘lsa ishonchsiz holat eslab qolinadi: tiklangandan keyin ham 30 daqiqa kutiladi.
   */
  async assess(
    schoolId: number,
    track = false,
    now = Date.now(),
  ): Promise<EntryHealth> {
    const terminals: Row[] = await this.dataSource.query(
      `SELECT id, pushLastReceivedAt, lastSeenAt, lastSuccessfulSyncAt
         FROM terminals
        WHERE schoolId = ? AND direction = 'IN' AND isActive = 1 AND archivedAt IS NULL`,
      [schoolId],
    );
    const client = this.redis.getClient();
    const bad: number[] = [];
    let reason: EntryReason = 'OK';

    if (terminals.length === 0) {
      reason = 'NO_ENTRY_TERMINAL';
    } else {
      for (const terminal of terminals) {
        const id = Number(terminal.id);
        const times = [
          terminal.pushLastReceivedAt,
          terminal.lastSeenAt,
          terminal.lastSuccessfulSyncAt,
        ]
          .filter((value): value is Date => value instanceof Date)
          .map((value) => value.getTime());
        const lastSignal = times.length > 0 ? Math.max(...times) : 0;
        if (now - lastSignal > SIGNAL_FRESH_MS) {
          bad.push(id);
          reason = 'STALE';
        } else if ((await client.exists(`${PUSH_LAG_KEY_PREFIX}${id}`)) > 0) {
          bad.push(id);
          if (reason === 'OK') reason = 'LAGGING';
        }
      }
    }

    if (reason !== 'OK') {
      if (track)
        await client.set(HOLD_KEY(schoolId), String(now), 'EX', 4 * 3600);
    } else {
      const since = Number(await client.get(HOLD_KEY(schoolId)));
      if (
        Number.isFinite(since) &&
        since > 0 &&
        now - since < RECOVERY_GRACE_MS
      )
        reason = 'RECOVERING';
    }
    return {
      ok: reason === 'OK',
      reason,
      terminals: terminals.length,
      unreliable: bad.length,
      terminalIds: bad.map(Number).filter(Number.isFinite).slice(0, 20),
    };
  }

  /** Bir kunda bir marta ogohlantirish yozish uchun belgi (true — birinchi marta). */
  async firstWarningToday(schoolId: number, date: string): Promise<boolean> {
    const ok = await this.redis
      .getClient()
      .set(
        `edavomat:parent:entry-warned:${schoolId}:${date}`,
        '1',
        'EX',
        20 * 3600,
        'NX',
      );
    return ok === 'OK';
  }

  describe(health: EntryHealth): string {
    return str(
      {
        OK: 'ok',
        NO_ENTRY_TERMINAL: 'faol kirish terminali yo‘q',
        STALE: `kirish terminali javob bermayapti (${health.terminalIds.join(', ')})`,
        LAGGING: `terminal eski hodisalarni yetkazmoqda (${health.terminalIds.join(', ')})`,
        RECOVERING: 'terminal endigina tiklandi (30 daqiqa kutilmoqda)',
      }[health.reason],
    );
  }
}
