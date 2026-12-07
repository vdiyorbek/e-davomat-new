import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  TelegramApiService,
  TelegramError,
  telegramConfig,
} from '../parent-notify/telegram-api.service';
import {
  OPEN_LABEL,
  notificationPath,
  notifyLanguage,
  renderNotification,
} from './telegram-texts';

export interface TelegramNotification {
  userId: number;
  type: string;
  payload?: Record<string, unknown>;
}

interface Pending {
  chatId: number;
  userId: number;
  text: string;
  button: { text: string; url: string } | null;
}

/** Telegram cheklovi: sekundiga ~30 xabar; xavfsiz tezlik. */
const PER_SECOND = 20;
const MAX_QUEUE = 5000;

/**
 * Sayt ichidagi bildirishnomalarni ulangan xodimlarning Telegramiga ham yuboradi.
 * Hech qachon asosiy jarayonni to‘xtatmaydi: xatolar jurnalga yoziladi.
 */
@Injectable()
export class TelegramNotifier {
  private readonly logger = new Logger(TelegramNotifier.name);
  private queue: Pending[] = [];
  private pumping = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
  ) {}

  /** Navbatga qo‘yadi va darhol qaytadi. */
  async deliver(items: TelegramNotification[]): Promise<void> {
    try {
      if (items.length === 0 || !this.telegram.configured) return;
      const userIds = [...new Set(items.map((item) => item.userId))];
      const links = await this.dataSource.query<
        { userId: number; telegramUserId: string | number; language: string }[]
      >(
        `SELECT l.userId, l.telegramUserId, l.language
           FROM user_telegram_links l JOIN users u ON u.id = l.userId
          WHERE l.notifyEnabled = 1 AND u.isActive = 1
            AND l.userId IN (${userIds.map(() => '?').join(',')})`,
        userIds,
      );
      if (links.length === 0) return;
      const byUser = new Map(links.map((link) => [Number(link.userId), link]));
      const { publicUrl } = telegramConfig();

      for (const item of items) {
        const link = byUser.get(item.userId);
        if (!link) continue;
        const lang = notifyLanguage(link.language);
        const text = renderNotification(item.type, item.payload ?? {}, lang);
        if (!text) continue;
        const path = notificationPath(item.type, item.payload ?? {});
        this.enqueue({
          chatId: Number(link.telegramUserId),
          userId: item.userId,
          text,
          button: publicUrl.startsWith('https://')
            ? {
                text: OPEN_LABEL[lang],
                url: `${publicUrl}/tg?to=${encodeURIComponent(path)}`,
              }
            : null,
        });
      }
      void this.pump();
    } catch (error: unknown) {
      this.logger.warn(
        `Telegram bildirishnomasini tayyorlab bo‘lmadi: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  private enqueue(message: Pending): void {
    if (this.queue.length >= MAX_QUEUE) {
      this.logger.warn(
        'Telegram bildirishnoma navbati to‘ldi, xabar tashlandi',
      );
      return;
    }
    this.queue.push(message);
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, PER_SECOND);
        await Promise.all(batch.map((message) => this.send(message)));
        if (this.queue.length > 0)
          await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } finally {
      this.pumping = false;
    }
  }

  private async send(message: Pending): Promise<void> {
    try {
      await this.telegram.sendMessage(message.chatId, message.text, {
        ...(message.button
          ? {
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: message.button.text,
                      web_app: { url: message.button.url },
                    },
                  ],
                ],
              },
            }
          : {}),
      });
    } catch (error: unknown) {
      // Foydalanuvchi botni bloklagan yoki chatni o‘chirgan: keyingi urinishlar to‘xtatiladi.
      if (
        error instanceof TelegramError &&
        (error.code === 403 || error.code === 400) &&
        /blocked|deactivated|not found|chat/i.test(error.message)
      ) {
        await this.dataSource
          .query(
            'UPDATE user_telegram_links SET notifyEnabled = 0 WHERE userId = ?',
            [message.userId],
          )
          .catch(() => undefined);
      }
    }
  }
}
