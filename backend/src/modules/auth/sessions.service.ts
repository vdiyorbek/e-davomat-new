import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

interface SessionRow {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  channel: string | null;
  userAgent: string | null;
  ip: string | null;
}

/** Foydalanuvchining faol sessiyalari (kirgan qurilmalar) va ularni tugatish. */
@Injectable()
export class SessionsService {
  constructor(private readonly dataSource: DataSource) {}

  async list(userId: number, currentSessionId?: string) {
    const rows = await this.dataSource.query<SessionRow[]>(
      `SELECT id, createdAt, updatedAt, expiresAt, channel, userAgent, ip
         FROM auth_sessions
        WHERE userId = ? AND revokedAt IS NULL AND expiresAt > NOW(3)
        ORDER BY updatedAt DESC`,
      [userId],
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt,
        lastActiveAt: row.updatedAt,
        expiresAt: row.expiresAt,
        channel: row.channel,
        userAgent: row.userAgent,
        ip: row.ip,
        current: row.id === currentSessionId,
      })),
    };
  }

  /** Bitta sessiyani tugatadi (faqat shu foydalanuvchiniki). */
  async revoke(userId: number, sessionId: string): Promise<void> {
    const result = await this.dataSource.query<{ affectedRows: number }>(
      `UPDATE auth_sessions SET revokedAt = NOW(3)
        WHERE id = ? AND userId = ? AND revokedAt IS NULL`,
      [sessionId, userId],
    );
    if (!result.affectedRows) throw new NotFoundException('Sessiya topilmadi');
  }

  /** Hamma sessiyani (ixtiyoriy ravishda joriysidan tashqari) tugatadi; tugatilganlar sonini qaytaradi. */
  async revokeAll(userId: number, exceptSessionId?: string): Promise<number> {
    const result = await this.dataSource.query<{ affectedRows: number }>(
      `UPDATE auth_sessions SET revokedAt = NOW(3)
        WHERE userId = ? AND revokedAt IS NULL ${exceptSessionId ? 'AND id <> ?' : ''}`,
      exceptSessionId ? [userId, exceptSessionId] : [userId],
    );
    return Number(result.affectedRows ?? 0);
  }
}
