import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { UserRole } from '../users/enums/user-role.enum';
import { TelegramNotifier } from './telegram-notifier.service';

export type NotificationType =
  | 'EXCUSE_SUBMITTED'
  | 'EXCUSE_APPROVED'
  | 'EXCUSE_REJECTED'
  | 'ABSENT_STREAK'
  | 'SYSTEM_ALERT'
  | 'SYSTEM_RECOVERED'
  | 'AUTO_SYNC_STALLED'
  | 'ANNOUNCEMENT'
  | 'ANNOUNCEMENT_REMINDER'
  | 'EXPORT_READY'
  | 'EXPORT_FAILED'
  | 'PARENT_FEEDBACK'
  | 'PARENT_LINK_REQUEST'
  | 'BROADCAST_DONE';

export interface NewNotification {
  userId: number;
  type: NotificationType;
  payload?: Record<string, unknown>;
  dedupeKey?: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegramNotifier: TelegramNotifier,
  ) {}

  /** Bildirishnoma yuborish. Xatolik asosiy jarayonni to‘xtatmaydi. */
  async notify(items: NewNotification[]): Promise<void> {
    if (items.length === 0) return;
    try {
      const fresh: NewNotification[] = [];
      for (let i = 0; i < items.length; i += 200) {
        const chunk = items.slice(i, i + 200);
        // Allaqachon yuborilganlarni (dedupeKey) Telegramga qayta yubormaymiz.
        const keyed = chunk.filter((n) => n.dedupeKey);
        const existing = new Set<string>();
        if (keyed.length > 0) {
          const rows: { userId: number; dedupeKey: string }[] =
            await this.dataSource.query(
              `SELECT userId, dedupeKey FROM notifications
                WHERE (userId, dedupeKey) IN (${keyed.map(() => '(?, ?)').join(', ')})`,
              keyed.flatMap((n) => [n.userId, n.dedupeKey]),
            );
          for (const row of rows)
            existing.add(`${Number(row.userId)}:${row.dedupeKey}`);
        }
        await this.dataSource.query(
          `INSERT IGNORE INTO notifications (userId, type, payload, dedupeKey)
           VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}`,
          chunk.flatMap((n) => [
            n.userId,
            n.type,
            n.payload ? JSON.stringify(n.payload) : null,
            n.dedupeKey ?? null,
          ]),
        );
        for (const n of chunk) {
          if (!n.dedupeKey || !existing.has(`${n.userId}:${n.dedupeKey}`))
            fresh.push(n);
        }
      }
      void this.telegramNotifier.deliver(fresh);
    } catch (error) {
      this.logger.warn(
        `Bildirishnoma yuborilmadi: ${(error as Error).message}`,
      );
    }
  }

  /** Maktabning faol maktab administratorlari. */
  async schoolAdminIds(schoolId: number): Promise<number[]> {
    const rows: { id: number }[] = await this.dataSource.query(
      `SELECT id FROM users WHERE role = ? AND schoolId = ? AND isActive = 1`,
      [UserRole.SCHOOL_ADMIN, schoolId],
    );
    return rows.map((r) => Number(r.id));
  }

  async list(userId: number, limit: number, onlyUnread: boolean) {
    const rows: {
      id: number;
      type: string;
      payload: unknown;
      readAt: Date | null;
      createdAt: Date;
      doneAt: Date | null;
    }[] = await this.dataSource.query(
      `SELECT n.id, n.type, n.payload, n.readAt, n.createdAt, ar.doneAt
         FROM notifications n
         LEFT JOIN announcement_recipients ar ON ar.notificationId = n.id
        WHERE n.userId = ? ${onlyUnread ? 'AND n.readAt IS NULL' : ''}
        ORDER BY n.id DESC LIMIT ?`,
      [userId, limit],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      type: r.type,
      payload:
        typeof r.payload === 'string'
          ? (JSON.parse(r.payload) as Record<string, unknown>)
          : (r.payload ?? {}),
      readAt: r.readAt,
      createdAt: r.createdAt,
      doneAt: r.doneAt,
    }));
  }

  async unreadCount(userId: number): Promise<number> {
    const [row]: { c: number }[] = await this.dataSource.query(
      'SELECT COUNT(*) AS c FROM notifications WHERE userId = ? AND readAt IS NULL',
      [userId],
    );
    return Number(row?.c ?? 0);
  }

  async markRead(userId: number, id: number): Promise<void> {
    await this.dataSource.query(
      'UPDATE notifications SET readAt = NOW(3) WHERE id = ? AND userId = ? AND readAt IS NULL',
      [id, userId],
    );
  }

  async markAllRead(userId: number): Promise<void> {
    await this.dataSource.query(
      'UPDATE notifications SET readAt = NOW(3) WHERE userId = ? AND readAt IS NULL',
      [userId],
    );
  }
}
