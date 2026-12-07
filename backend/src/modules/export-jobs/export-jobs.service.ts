import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { DataSource } from 'typeorm';

import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { ParentMessageExportService } from '../parent-notify/parent-message-export.service';
import type { MessageFilterInput } from '../parent-notify/parent-message-filter';
import { DailyAttendanceExportService } from '../daily-attendance/daily-attendance-export.service';
import { DailyAttendancePeriodService } from '../daily-attendance/daily-attendance-period.service';
import { GetAttendancePeriodQueryDto } from '../daily-attendance/dto/get-attendance-period-query.dto';
import { MembershipType } from '../school-memberships/school-membership.entity';
import { UserRole } from '../users/enums/user-role.enum';
import {
  EXPORT_JOB,
  EXPORT_MAX_ACTIVE_PER_USER,
  EXPORT_QUEUE,
  EXPORT_QUICK_DAYS,
  EXPORT_QUICK_ROWS,
  PARENT_MESSAGES_KIND,
} from './export-jobs.constants';
import type { ExportQueueJob } from './export-jobs.constants';
import {
  CreateExportJobDto,
  ExportKind,
  ExportMembership,
} from './dto/create-export-job.dto';

export const EXPORT_DIR = resolve(process.cwd(), 'uploads', 'exports');

export interface ExportJobParams {
  kind: ExportKind;
  membershipType: MembershipType;
  query: Record<string, unknown>;
  /** Eksport yaratilgan paytdagi foydalanuvchi ko‘lami. */
  user: AuthenticatedUser;
}

interface JobRow {
  id: number | string;
  userId: number;
  kind: string;
  membershipType: string;
  params: ExportJobParams | string;
  status: string;
  progressRows: number;
  totalRows: number | null;
  fileName: string | null;
  filePath: string | null;
  fileSize: number | string | null;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  expiresAt: Date | null;
}

export function parseParams(value: ExportJobParams | string): ExportJobParams {
  return typeof value === 'string'
    ? (JSON.parse(value) as ExportJobParams)
    : value;
}

@Injectable()
export class ExportJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExportJobsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue(EXPORT_QUEUE) private readonly queue: Queue<ExportQueueJob>,
    private readonly rowsExport: DailyAttendanceExportService,
    private readonly periodExport: DailyAttendancePeriodService,
    private readonly messagesExport: ParentMessageExportService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Server qayta ishga tushganda bajarilayotgan topshiriqlar to‘xtagan bo‘ladi.
    await this.dataSource
      .query(
        `UPDATE export_jobs SET status = 'FAILED', error = ?, finishedAt = NOW(3)
          WHERE status = 'RUNNING'`,
        ['Server qayta ishga tushdi. Qayta urinib ko‘ring.'],
      )
      .catch(() => undefined);
    void this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Muddati o‘tgan fayllarni o‘chiradi. */
  async cleanup(): Promise<void> {
    try {
      const rows: { id: number; filePath: string | null }[] =
        await this.dataSource.query(
          `SELECT id, filePath FROM export_jobs WHERE expiresAt IS NOT NULL AND expiresAt < NOW(3) LIMIT 500`,
        );
      for (const row of rows) await this.removeFile(row.filePath);
      if (rows.length > 0) {
        await this.dataSource.query(
          `DELETE FROM export_jobs WHERE id IN (${rows.map(() => '?').join(',')})`,
          rows.map((row) => row.id),
        );
      }
    } catch (error: unknown) {
      this.logger.warn(
        `Eksport fayllarini tozalab bo‘lmadi: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  async removeFile(filePath: string | null): Promise<void> {
    const absolute = this.safePath(filePath);
    if (absolute) await unlink(absolute).catch(() => undefined);
  }

  /** Faqat eksport papkasi ichidagi yo‘lga ruxsat. */
  private safePath(filePath: string | null): string | null {
    if (!filePath) return null;
    const absolute = resolve(process.cwd(), filePath);
    const rel = relative(EXPORT_DIR, absolute);
    if (
      rel === '' ||
      rel.startsWith(`..${sep}`) ||
      rel === '..' ||
      isAbsolute(rel)
    )
      return null;
    return absolute;
  }

  async create(user: AuthenticatedUser, dto: CreateExportJobDto) {
    const membershipType =
      dto.membershipType === ExportMembership.TEACHER
        ? MembershipType.TEACHER
        : MembershipType.STUDENT;
    const query = { ...dto.query };
    const summary = dto.kind === ExportKind.SUMMARY;
    if (summary) query.dateTo = query.dateTo ?? query.date;

    // So‘rovni darhol tekshiramiz va hajmini baholaymiz.
    const prepared = summary
      ? await this.periodExport.prepare(
          query as GetAttendancePeriodQueryDto,
          user,
          membershipType,
        )
      : await this.rowsExport.prepare(query, user, membershipType);
    const days = prepared.dates.length;
    const estimatedRows = prepared.estimatedRows;

    // Bir xil so‘rovni qayta yaratmaymiz.
    const { page: _page, limit: _limit, ...filters } = query;
    void _page;
    void _limit;
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          user.id,
          dto.kind,
          membershipType,
          Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)),
        ]),
      )
      .digest('hex');

    const existing: JobRow[] = await this.dataSource.query(
      `SELECT * FROM export_jobs
        WHERE userId = ? AND paramsHash = ?
          AND (status IN ('QUEUED','RUNNING')
               OR (status = 'DONE' AND createdAt > DATE_SUB(NOW(3), INTERVAL 10 MINUTE)))
        ORDER BY id DESC LIMIT 1`,
      [user.id, hash],
    );
    if (existing[0]) {
      return {
        job: this.present(existing[0]),
        quick: false,
        reused: true,
        estimatedRows,
      };
    }

    const [{ active }] = await this.dataSource.query<{ active: string }[]>(
      `SELECT COUNT(*) AS active FROM export_jobs WHERE userId = ? AND status IN ('QUEUED','RUNNING')`,
      [user.id],
    );
    if (Number(active) >= EXPORT_MAX_ACTIVE_PER_USER) {
      throw new BadRequestException(
        `Bir vaqtda ko‘pi bilan ${EXPORT_MAX_ACTIVE_PER_USER} ta eksport tayyorlanishi mumkin. Avval boshlanganlari tugashini kuting.`,
      );
    }

    const params: ExportJobParams = {
      kind: dto.kind,
      membershipType,
      query: filters,
      user,
    };
    const result = await this.dataSource.query<{ insertId: number }>(
      `INSERT INTO export_jobs (userId, kind, membershipType, params, paramsHash, status, totalRows)
       VALUES (?, ?, ?, ?, ?, 'QUEUED', ?)`,
      [
        user.id,
        dto.kind,
        membershipType,
        JSON.stringify(params),
        hash,
        estimatedRows,
      ],
    );
    const jobId = Number(result.insertId);
    await this.queue.add(
      EXPORT_JOB,
      { jobId },
      { removeOnComplete: true, removeOnFail: true, attempts: 1 },
    );

    const [row] = await this.dataSource.query<JobRow[]>(
      `SELECT * FROM export_jobs WHERE id = ?`,
      [jobId],
    );
    return {
      job: this.present(row),
      quick: estimatedRows <= EXPORT_QUICK_ROWS && days <= EXPORT_QUICK_DAYS,
      reused: false,
      estimatedRows,
    };
  }

  /** Xabarlar jurnalini Excelga yuklash topshirig‘i (orqa fonda; faqat bosh admin chaqiradi). */
  async createMessages(user: AuthenticatedUser, input: MessageFilterInput) {
    const { filter, total } = await this.messagesExport.prepare(input);
    const query = filter.clean;
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          user.id,
          PARENT_MESSAGES_KIND,
          Object.entries(query).sort(([a], [b]) => a.localeCompare(b)),
        ]),
      )
      .digest('hex');
    const existing: JobRow[] = await this.dataSource.query(
      `SELECT * FROM export_jobs
        WHERE userId = ? AND paramsHash = ?
          AND (status IN ('QUEUED','RUNNING')
               OR (status = 'DONE' AND createdAt > DATE_SUB(NOW(3), INTERVAL 10 MINUTE)))
        ORDER BY id DESC LIMIT 1`,
      [user.id, hash],
    );
    if (existing[0]) {
      return { job: this.present(existing[0]), reused: true, totalRows: total };
    }
    const [{ active }] = await this.dataSource.query<{ active: string }[]>(
      `SELECT COUNT(*) AS active FROM export_jobs WHERE userId = ? AND status IN ('QUEUED','RUNNING')`,
      [user.id],
    );
    if (Number(active) >= EXPORT_MAX_ACTIVE_PER_USER) {
      throw new BadRequestException(
        `Bir vaqtda ko‘pi bilan ${EXPORT_MAX_ACTIVE_PER_USER} ta eksport tayyorlanishi mumkin. Avval boshlanganlari tugashini kuting.`,
      );
    }
    const params = {
      kind: PARENT_MESSAGES_KIND,
      membershipType: MembershipType.STUDENT,
      query,
      user,
    };
    const result = await this.dataSource.query<{ insertId: number }>(
      `INSERT INTO export_jobs (userId, kind, membershipType, params, paramsHash, status, totalRows)
       VALUES (?, ?, ?, ?, ?, 'QUEUED', ?)`,
      [
        user.id,
        PARENT_MESSAGES_KIND,
        MembershipType.STUDENT,
        JSON.stringify(params),
        hash,
        total,
      ],
    );
    const jobId = Number(result.insertId);
    await this.queue.add(
      EXPORT_JOB,
      { jobId },
      { removeOnComplete: true, removeOnFail: true, attempts: 1 },
    );
    const [row] = await this.dataSource.query<JobRow[]>(
      `SELECT * FROM export_jobs WHERE id = ?`,
      [jobId],
    );
    return { job: this.present(row), reused: false, totalRows: total };
  }

  async list(
    user: AuthenticatedUser,
    scope: 'attendance' | 'messages' = 'attendance',
  ) {
    const rows: JobRow[] = await this.dataSource.query(
      `SELECT * FROM export_jobs WHERE userId = ? AND kind ${scope === 'messages' ? '=' : '<>'} ? ORDER BY id DESC LIMIT 30`,
      [user.id, PARENT_MESSAGES_KIND],
    );
    return { items: rows.map((row) => this.present(row)) };
  }

  private async own(id: number, user: AuthenticatedUser): Promise<JobRow> {
    const [row] = await this.dataSource.query<JobRow[]>(
      `SELECT * FROM export_jobs WHERE id = ?`,
      [id],
    );
    if (!row) throw new NotFoundException('Eksport topilmadi');
    if (Number(row.userId) !== user.id && user.role !== UserRole.SUPER_ADMIN)
      throw new ForbiddenException('Bu eksport sizga tegishli emas');
    return row;
  }

  async open(id: number, user: AuthenticatedUser) {
    const row = await this.own(id, user);
    const absolute = this.safePath(row.filePath);
    if (row.status !== 'DONE' || !absolute)
      throw new NotFoundException('Fayl hali tayyor emas');
    const info = await stat(absolute).catch(() => null);
    if (!info) throw new NotFoundException('Fayl serverdan o‘chirilgan');
    return {
      fileName: row.fileName ?? `eksport-${id}.xlsx`,
      size: info.size,
      stream: createReadStream(absolute),
    };
  }

  /** Faol bo‘lsa — bekor qiladi, tugagan bo‘lsa — o‘chiradi. */
  async remove(id: number, user: AuthenticatedUser) {
    const row = await this.own(id, user);
    if (row.status === 'QUEUED' || row.status === 'RUNNING') {
      await this.dataSource.query(
        `UPDATE export_jobs SET status = 'CANCELED', finishedAt = NOW(3) WHERE id = ? AND status IN ('QUEUED','RUNNING')`,
        [id],
      );
      return { status: 'CANCELED' };
    }
    await this.removeFile(row.filePath);
    await this.dataSource.query(`DELETE FROM export_jobs WHERE id = ?`, [id]);
    return { status: 'DELETED' };
  }

  present(row: JobRow) {
    const params = parseParams(row.params);
    const q = params.query as Record<string, string | number | undefined>;
    return {
      id: Number(row.id),
      kind: row.kind,
      membershipType: row.membershipType,
      status: row.status,
      progressRows: Number(row.progressRows),
      totalRows: row.totalRows === null ? null : Number(row.totalRows),
      fileName: row.fileName,
      fileSize: row.fileSize === null ? null : Number(row.fileSize),
      error: row.error,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
      expiresAt: row.expiresAt,
      from: q.date ?? q.from ?? null,
      to: q.dateTo ?? q.date ?? q.to ?? null,
      filters: {
        regionId: q.regionId ?? null,
        districtId: q.districtId ?? null,
        schoolId: q.schoolId ?? null,
        classId: q.classId ?? null,
        attendanceStatus: q.attendanceStatus ?? null,
        search: q.search ?? q.q ?? null,
        pnfl: q.pnfl ?? null,
        status: q.status ?? null,
        messageKind: q.kind ?? null,
      },
    };
  }
}
