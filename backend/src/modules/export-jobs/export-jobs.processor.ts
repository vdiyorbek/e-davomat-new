import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { DataSource } from 'typeorm';

import { ParentMessageExportService } from '../parent-notify/parent-message-export.service';
import { DailyAttendanceExportService } from '../daily-attendance/daily-attendance-export.service';
import type { ExportRunOptions } from '../daily-attendance/daily-attendance-export.service';
import { DailyAttendancePeriodService } from '../daily-attendance/daily-attendance-period.service';
import { GetAttendancePeriodQueryDto } from '../daily-attendance/dto/get-attendance-period-query.dto';
import { GetDailyAttendanceQueryDto } from '../daily-attendance/dto/get-daily-attendance-query.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { MembershipType } from '../school-memberships/school-membership.entity';
import { ExportKind } from './dto/create-export-job.dto';
import {
  EXPORT_QUEUE,
  EXPORT_RETENTION_DAYS,
  PARENT_MESSAGES_KIND,
} from './export-jobs.constants';
import type { ExportQueueJob } from './export-jobs.constants';
import { EXPORT_DIR, parseParams } from './export-jobs.service';

@Processor(EXPORT_QUEUE, { concurrency: 2 })
export class ExportJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportJobsProcessor.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly rowsExport: DailyAttendanceExportService,
    private readonly periodExport: DailyAttendancePeriodService,
    private readonly notifications: NotificationsService,
    private readonly messagesExport: ParentMessageExportService,
  ) {
    super();
  }

  async process(job: Job<ExportQueueJob>): Promise<void> {
    const jobId = job.data.jobId;
    const claimed = await this.dataSource.query<{ affectedRows: number }>(
      `UPDATE export_jobs SET status = 'RUNNING', startedAt = NOW(3) WHERE id = ? AND status = 'QUEUED'`,
      [jobId],
    );
    if (!claimed.affectedRows) return; // bekor qilingan yoki allaqachon olingan

    const [row] = await this.dataSource.query<
      { userId: number; params: string | object }[]
    >(`SELECT userId, params FROM export_jobs WHERE id = ?`, [jobId]);
    const params = parseParams(row.params as never);
    const summary = params.kind === ExportKind.SUMMARY;
    const membershipType = params.membershipType;
    const prefix =
      membershipType === MembershipType.TEACHER ? 'oqituvchilar' : 'oquvchilar';
    const query = params.query as Record<string, string>;
    const isMessages = (params.kind as string) === PARENT_MESSAGES_KIND;
    const from = isMessages ? query.from : query.date;
    const to = isMessages ? query.to : (query.dateTo ?? query.date);
    const fileName = isMessages
      ? `ota-onalarga-xabarlar-${from ?? 'boshidan'}_${to ?? 'hozirgacha'}.xlsx`
      : summary
        ? `${prefix}-davomat-jamlama-${from}_${to}.xlsx`
        : `${prefix}-davomat-${to !== from ? `${from}_${to}` : from}.xlsx`;

    await mkdir(EXPORT_DIR, { recursive: true });
    const stored = `uploads/exports/${randomUUID()}.xlsx`;
    const absolute = join(process.cwd(), stored);

    let cancelled = false;
    let lastCheck = 0;
    let lastSave = 0;
    const options: ExportRunOptions = {
      isCancelled: async () => {
        if (cancelled) return true;
        if (Date.now() - lastCheck < 2000) return false;
        lastCheck = Date.now();
        const [state] = await this.dataSource.query<{ status: string }[]>(
          `SELECT status FROM export_jobs WHERE id = ?`,
          [jobId],
        );
        cancelled = !state || state.status !== 'RUNNING';
        return cancelled;
      },
      onProgress: (done, total) => {
        if (Date.now() - lastSave < 1500) return;
        lastSave = Date.now();
        void this.dataSource
          .query(
            `UPDATE export_jobs SET progressRows = ?, totalRows = COALESCE(?, totalRows) WHERE id = ? AND status = 'RUNNING'`,
            [done, total, jobId],
          )
          .catch(() => undefined);
      },
    };

    const stream = createWriteStream(absolute);
    try {
      if (isMessages) {
        await this.messagesExport.write(stream, query, options);
      } else if (summary) {
        const prepared = await this.periodExport.prepare(
          query as unknown as GetAttendancePeriodQueryDto,
          params.user,
          membershipType,
        );
        await this.periodExport.write(
          stream,
          prepared,
          membershipType,
          options,
        );
      } else {
        const typed = query as unknown as GetDailyAttendanceQueryDto;
        const prepared = await this.rowsExport.prepare(
          typed,
          params.user,
          membershipType,
        );
        await this.rowsExport.write(
          stream,
          prepared,
          typed,
          params.user,
          membershipType,
          options,
        );
      }
      if (cancelled) {
        stream.destroy();
        await unlink(absolute).catch(() => undefined);
        return;
      }
      await finished(stream);
      const info = await stat(absolute);
      await this.dataSource.query(
        `UPDATE export_jobs
            SET status = 'DONE', fileName = ?, filePath = ?, fileSize = ?,
                progressRows = COALESCE(totalRows, progressRows), finishedAt = NOW(3),
                expiresAt = DATE_ADD(NOW(3), INTERVAL ? DAY)
          WHERE id = ? AND status = 'RUNNING'`,
        [fileName, stored, info.size, EXPORT_RETENTION_DAYS, jobId],
      );
      await this.notifications.notify([
        {
          userId: Number(row.userId),
          type: 'EXPORT_READY',
          payload: { jobId, fileName },
          dedupeKey: `export:${jobId}`,
        },
      ]);
    } catch (error: unknown) {
      stream.destroy();
      await unlink(absolute).catch(() => undefined);
      const message =
        error instanceof Error ? error.message : 'Noma’lum xatolik';
      this.logger.warn(`Eksport #${jobId} xato bilan tugadi: ${message}`);
      await this.dataSource
        .query(
          `UPDATE export_jobs SET status = 'FAILED', error = ?, finishedAt = NOW(3) WHERE id = ? AND status = 'RUNNING'`,
          [message.slice(0, 250), jobId],
        )
        .catch(() => undefined);
      await this.notifications.notify([
        {
          userId: Number(row.userId),
          type: 'EXPORT_FAILED',
          payload: { jobId, fileName },
          dedupeKey: `export:${jobId}`,
        },
      ]);
    }
  }
}
