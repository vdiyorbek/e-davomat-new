import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { ParentBroadcastService } from './parent-broadcast.service';

/**
 * Rejalashtirilgan e’lonlar: vaqti kelganlarini navbatga qo‘yadi (har 20 soniyada), shundan keyin
 * odatdagi yuboruvchi ularni jo‘natadi. Yuborish rejalashtirilgan vaqtdan ko‘pi bilan ~30 soniya kechikadi.
 */
@Injectable()
export class ParentBroadcastReleaseJob {
  private readonly logger = new Logger(ParentBroadcastReleaseJob.name);
  private running = false;

  constructor(private readonly broadcasts: ParentBroadcastService) {}

  @Cron('*/20 * * * * *', { timeZone: 'Asia/Tashkent' })
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.broadcasts.releaseDue();
    } catch (error) {
      this.logger.error(
        `Rejalashtirilgan e’lonlarni tekshirib bo‘lmadi: ${(error as Error).message}`,
      );
    } finally {
      this.running = false;
    }
  }
}
