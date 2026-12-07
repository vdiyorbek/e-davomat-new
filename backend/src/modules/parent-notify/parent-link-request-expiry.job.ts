import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { ParentChildrenAdminService } from './parent-children-admin.service';

/** Ota-ona so‘rovlari: 7 kundan keyin ko‘rib chiqilmagan bo‘lsa muddati tugagan deb belgilanadi (soatiga bir marta). */
@Injectable()
export class ParentLinkRequestExpiryJob {
  private readonly logger = new Logger(ParentLinkRequestExpiryJob.name);

  constructor(private readonly requests: ParentChildrenAdminService) {}

  @Cron('20 * * * *', { timeZone: 'Asia/Tashkent' })
  async tick(): Promise<void> {
    try {
      const expired = await this.requests.expireStaleRequests(7);
      if (expired > 0) this.logger.log(`Muddati tugagan so‘rovlar: ${expired}`);
    } catch (error) {
      this.logger.error(
        `So‘rovlar muddatini tekshirib bo‘lmadi: ${(error as Error).message}`,
      );
    }
  }
}
