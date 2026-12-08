import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { ParentBroadcastReportService } from './parent-broadcast-report.service';
import { ParentBroadcastService } from './parent-broadcast.service';

/**
 * Rejalashtirilgan e’lonlar: vaqti kelganlarini navbatga qo‘yadi (har 20 soniyada), shundan keyin
 * odatdagi yuboruvchi ularni jo‘natadi. Yuborish rejalashtirilgan vaqtdan ko‘pi bilan ~30 soniya kechikadi.
 * Shu davrda tugagan e’lonlar haqida yuborgan administratorga hisobot ham yuboriladi.
 */
@Injectable()
export class ParentBroadcastReleaseJob {
  private readonly logger = new Logger(ParentBroadcastReleaseJob.name);
  private running = false;

  constructor(
    private readonly broadcasts: ParentBroadcastService,
    private readonly reports: ParentBroadcastReportService,
  ) {}

  @Cron('*/20 * * * * *', { timeZone: 'Asia/Tashkent' })
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.broadcasts.releaseDue();
      await this.reports.reportFinished();
    } catch (error) {
      this.logger.error(
        `Rejalashtirilgan e’lonlarni tekshirib bo‘lmadi: ${(error as Error).message}`,
      );
    } finally {
      this.running = false;
    }
  }
}
