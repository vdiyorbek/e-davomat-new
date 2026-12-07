import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { TelegramApiService, TelegramError } from './telegram-api.service';
import { str } from './str';

type Row = Record<string, unknown>;

export interface RecheckState {
  running: boolean;
  total: number;
  done: number;
  restored: number;
  stillBlocked: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
}

const PARALLEL = 10;

/**
 * «Bloklagan» deb belgilangan ota-onalarni jimgina qayta tekshiradi: Telegram'ga «yozmoqda» belgisi
 * (sendChatAction) yuboriladi — foydalanuvchiga xabar ko‘rinmaydi. Chat ochiq bo‘lsa belgi olib tashlanadi,
 * bot haqiqatan bloklangan bo‘lsa (403) qoladi. Sabab: 400 xatolari ham «bloklangan» deb belgilangan bo‘lishi mumkin.
 */
@Injectable()
export class ParentBlockedRecheckService {
  private readonly logger = new Logger(ParentBlockedRecheckService.name);
  private state: RecheckState = {
    running: false,
    total: 0,
    done: 0,
    restored: 0,
    stillBlocked: 0,
    failed: 0,
    startedAt: null,
    finishedAt: null,
  };

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
  ) {}

  status(): RecheckState {
    return { ...this.state };
  }

  async start(): Promise<RecheckState> {
    if (this.state.running) return this.status();
    const rows: Row[] = await this.dataSource.query(
      'SELECT id, chatId FROM parent_telegram_links WHERE blockedAt IS NOT NULL',
    );
    this.state = {
      running: true,
      total: rows.length,
      done: 0,
      restored: 0,
      stillBlocked: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    void this.run(rows);
    return this.status();
  }

  private async run(rows: Row[]): Promise<void> {
    let index = 0;
    const worker = async (): Promise<void> => {
      while (index < rows.length) {
        const row = rows[index++];
        if (!row) break;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            await this.telegram.call('sendChatAction', {
              chat_id: str(row.chatId),
              action: 'typing',
            });
            await this.dataSource.query(
              'UPDATE parent_telegram_links SET blockedAt = NULL WHERE id = ?',
              [Number(row.id)],
            );
            this.state.restored++;
            break;
          } catch (error) {
            if (error instanceof TelegramError && error.code === 429) {
              if (attempt < 3) {
                await new Promise((resolve) =>
                  setTimeout(resolve, (error.retryAfter ?? 3) * 1000),
                );
                continue;
              }
              this.state.failed++;
            } else if (
              error instanceof TelegramError &&
              (error.code === 403 || error.code === 400)
            ) {
              this.state.stillBlocked++;
            } else {
              this.state.failed++;
            }
            break;
          }
        }
        this.state.done++;
      }
    };
    try {
      await Promise.all(Array.from({ length: PARALLEL }, () => worker()));
    } catch (error) {
      this.logger.warn(`Qayta tekshirish: ${(error as Error).message}`);
    } finally {
      this.state.running = false;
      this.state.finishedAt = new Date().toISOString();
      this.logger.log(
        `Bloklanganlarni qayta tekshirish: tiklandi ${this.state.restored}, bloklangan ${this.state.stillBlocked}, xato ${this.state.failed}`,
      );
    }
  }
}
