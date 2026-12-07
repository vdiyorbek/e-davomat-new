import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { RedisService } from '../../redis/redis.service';
import { str } from './str';
import { TelegramApiService } from './telegram-api.service';

const KEY_PREFIX = 'edavomat:bot:kbd-cleared:';
const STATUS_KEY = 'edavomat:bot:kbd-sweep';
const BATCH = 500;

export interface SweepStatus {
  state: 'IDLE' | 'RUNNING' | 'DONE';
  total: number;
  done: number;
  skipped: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
}

const IDLE: SweepStatus = {
  state: 'IDLE',
  total: 0,
  done: 0,
  skipped: 0,
  failed: 0,
  startedAt: null,
  finishedAt: null,
};

/**
 * Barcha ota-onalar chatidagi eski pastki klaviaturani bir martalik tozalash.
 * Har chatga jim (ovozsiz) xabar yuboriladi: klaviatura o‘chadi, xabar darhol o‘chiriladi.
 * Telegram limitlariga mos sekin ishlaydi; to‘xtab qolsa, qayta ishga tushganda kerakli chatlardan davom etadi.
 */
@Injectable()
export class ParentKeyboardSweepService {
  private readonly logger = new Logger(ParentKeyboardSweepService.name);
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly redis: RedisService,
  ) {}

  async status(): Promise<SweepStatus> {
    const raw = await this.redis.getClient().get(STATUS_KEY);
    if (!raw) return IDLE;
    try {
      return { ...IDLE, ...(JSON.parse(raw) as Partial<SweepStatus>) };
    } catch {
      return IDLE;
    }
  }

  private async save(status: SweepStatus): Promise<void> {
    await this.redis
      .getClient()
      .set(STATUS_KEY, JSON.stringify(status), 'EX', 7 * 86400);
  }

  /** Fonda ishga tushiradi; allaqachon ishlayotgan bo‘lsa, hech narsa qilmaydi. */
  async start(delayMs = 90): Promise<SweepStatus> {
    const current = await this.status();
    if (this.running || current.state === 'RUNNING') return current;
    const [{ total }]: { total: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM parent_telegram_links
        WHERE blockedAt IS NULL AND chatId IS NOT NULL`,
    );
    const status: SweepStatus = {
      state: 'RUNNING',
      total: Number(total),
      done: 0,
      skipped: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    await this.save(status);
    this.running = true;
    void this.run(status, delayMs).finally(() => {
      this.running = false;
    });
    return status;
  }

  private async run(status: SweepStatus, delayMs: number): Promise<void> {
    let lastId = 0;
    try {
      for (;;) {
        const rows: { id: number; chatId: string }[] =
          await this.dataSource.query(
            `SELECT id, chatId FROM parent_telegram_links
            WHERE id > ? AND blockedAt IS NULL AND chatId IS NOT NULL
            ORDER BY id LIMIT ${BATCH}`,
            [lastId],
          );
        if (rows.length === 0) break;
        for (const row of rows) {
          lastId = Number(row.id);
          await this.sweepOne(str(row.chatId), status, delayMs);
        }
        await this.save(status);
      }
      status.state = 'DONE';
    } catch (error) {
      this.logger.error(
        `Klaviatura tozalash to‘xtadi: ${(error as Error).message}`,
      );
      status.state = 'IDLE';
    } finally {
      status.finishedAt = new Date().toISOString();
      await this.save(status).catch(() => undefined);
    }
  }

  private async sweepOne(
    chatId: string,
    status: SweepStatus,
    delayMs: number,
  ): Promise<void> {
    const key = `${KEY_PREFIX}${chatId}`;
    if ((await this.redis.getClient().exists(key)) === 1) {
      status.skipped += 1;
      return;
    }
    try {
      const sent = await this.telegram.sendMessage(chatId, '✅', {
        reply_markup: { remove_keyboard: true },
        disable_notification: true,
      });
      const id = (sent as { message_id?: number } | undefined)?.message_id;
      if (id) {
        await this.telegram
          .call('deleteMessage', { chat_id: chatId, message_id: id })
          .catch(() => undefined);
      }
      await this.redis.getClient().set(key, '1', 'EX', 90 * 86400);
      status.done += 1;
    } catch (error) {
      // Bloklagan yoki chat yo‘q bo‘lsa — o‘tkazib yuboriladi; boshqa xatoda navbatdagi chatga o‘tiladi.
      const message = (error as Error).message;
      if (/429|retry after/i.test(message)) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      status.failed += 1;
      this.logger.warn(`Klaviatura (${chatId}): ${message.slice(0, 120)}`);
    }
    if (delayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
