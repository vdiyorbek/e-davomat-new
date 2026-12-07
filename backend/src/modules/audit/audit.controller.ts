import { Controller, Get, Header, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DataSource } from 'typeorm';

import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';

class AuditQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  action?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  entityType?: string;

  /** Bo‘lim: harakat nomining birinchi qismi (masalan `student` → student.create, student.import). */
  @IsOptional()
  @Matches(/^[a-z_]{2,24}$/)
  group?: string;

  @IsOptional()
  @IsEnum(['OK', 'FAIL'])
  status?: 'OK' | 'FAIL';

  @IsOptional()
  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  to?: string;
}

type Row = Record<string, unknown>;

/** Audit jurnalini ko‘rish — faqat bosh administrator. */
@Controller('audit-logs')
@Roles(UserRole.SUPER_ADMIN)
export class AuditController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Query() query: AuditQueryDto) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.search?.trim()) {
      const like = `%${query.search.trim().replace(/[\\%_]/g, '\\$&')}%`;
      where.push('(userLogin LIKE ? OR entityId LIKE ? OR ip LIKE ?)');
      params.push(like, like, like);
    }
    if (query.action) {
      where.push('action = ?');
      params.push(query.action);
    }
    if (query.group) {
      where.push("action LIKE CONCAT(?, '.%')");
      params.push(query.group);
    }
    if (query.entityType) {
      where.push('entityType = ?');
      params.push(query.entityType);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    // Sanalar Toshkent vaqti bilan (UTC+5); baza UTC saqlaydi.
    if (query.from) {
      where.push('createdAt >= ?');
      params.push(new Date(`${query.from}T00:00:00+05:00`));
    }
    if (query.to) {
      where.push('createdAt < ?');
      params.push(
        new Date(new Date(`${query.to}T00:00:00+05:00`).getTime() + 86_400_000),
      );
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRow]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM audit_logs ${clause}`,
      params,
    );
    const total = Number(countRow?.total ?? 0);
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, createdAt, userId, userLogin, userRole, action, entityType, entityId, status, httpStatus, ip, details
         FROM audit_logs ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, query.limit, (query.page - 1) * query.limit],
    );
    return {
      data: rows.map((row) => ({
        ...row,
        id: Number(row.id),
        details:
          typeof row.details === 'string'
            ? (JSON.parse(row.details) as unknown)
            : row.details,
      })),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  /** Filtr uchun: mavjud harakat turlari. */
  @Get('actions')
  @Header('Cache-Control', 'private, no-store')
  async actions() {
    const rows: Row[] = await this.dataSource.query(
      `SELECT action, COUNT(*) AS n FROM audit_logs
        WHERE createdAt >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 180 DAY)
        GROUP BY action ORDER BY action`,
    );
    return rows.map((row) => ({
      action: String(row.action),
      count: Number(row.n),
    }));
  }
}
