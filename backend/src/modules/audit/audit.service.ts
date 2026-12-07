import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { sanitizeDetails } from './audit.sanitize';

export interface AuditEntry {
  userId?: number | null;
  userLogin?: string | null;
  userRole?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | number | null;
  status?: 'OK' | 'FAIL';
  httpStatus?: number | null;
  ip?: string | null;
  details?: unknown;
}

const RETENTION_DAYS = 540;

/** Muhim harakatlar jurnali. Yozish hech qachon asosiy amalni to‘xtatmaydi. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly dataSource: DataSource) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      const details = sanitizeDetails(entry.details);
      await this.dataSource.query(
        `INSERT INTO audit_logs (userId, userLogin, userRole, action, entityType, entityId, status, httpStatus, ip, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.userId ?? null,
          entry.userLogin?.slice(0, 50) ?? null,
          entry.userRole ?? null,
          entry.action.slice(0, 64),
          entry.entityType?.slice(0, 32) ?? null,
          entry.entityId === undefined || entry.entityId === null
            ? null
            : String(entry.entityId).slice(0, 64),
          entry.status ?? 'OK',
          entry.httpStatus ?? null,
          entry.ip?.slice(0, 64) ?? null,
          details ? JSON.stringify(details) : null,
        ],
      );
    } catch (error) {
      this.logger.error(
        `Audit yozilmadi (${entry.action}): ${(error as Error).message}`,
      );
    }
  }

  @Cron('0 10 3 * * *', { timeZone: 'Asia/Tashkent' })
  async purgeOld(): Promise<void> {
    try {
      await this.dataSource.query(
        'DELETE FROM audit_logs WHERE createdAt < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY) LIMIT 50000',
        [RETENTION_DAYS],
      );
    } catch (error) {
      this.logger.error(`Audit tozalash: ${(error as Error).message}`);
    }
  }
}
