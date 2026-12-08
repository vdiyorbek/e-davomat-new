import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { NotificationsService } from '../notifications/notifications.service';
import type { BroadcastTexts } from './parent-broadcast-texts';
import { str } from './str';

type Row = Record<string, unknown>;

/** Hisobot faqat yaqinda navbatga qo‘yilgan e’lonlar uchun: eskilari (masalan, yangilashdan oldingilari) takrorlanmaydi. */
const WINDOW_HOURS = 6;

/**
 * E’lon to‘liq yuborib bo‘lingach (navbatda hech narsa qolmaganda) uni yuborgan administratorga
 * natija haqida bildirishnoma: nechta yetdi, nechta yetmadi. Rejalashtirilgan e’lonlar uchun ayniqsa kerak —
 * ularni yuborish paytida hech kim ekran oldida bo‘lmaydi.
 */
@Injectable()
export class ParentBroadcastReportService {
  private readonly logger = new Logger(ParentBroadcastReportService.name);
  private readonly reported = new Set<number>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  /** Yangi hisobot yuborilgan e’lonlar soni. */
  async reportFinished(): Promise<number> {
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, createdByUserId, texts FROM parent_broadcasts
        WHERE queuedAt IS NOT NULL AND canceledAt IS NULL AND createdByUserId IS NOT NULL
          AND queuedAt >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${WINDOW_HOURS} HOUR)`,
    );
    const open = rows.filter((row) => !this.reported.has(Number(row.id)));
    if (open.length === 0) return 0;

    const counts: Row[] = await this.dataSource.query(
      `SELECT dedupeKey, status, COUNT(*) AS n FROM parent_messages
        WHERE dedupeKey IN (${open.map(() => '?').join(',')}) GROUP BY dedupeKey, status`,
      open.map((row) => `bc:${Number(row.id)}`),
    );
    const stats = new Map<string, Record<string, number>>();
    for (const row of counts) {
      const key = str(row.dedupeKey);
      stats.set(key, { ...stats.get(key), [str(row.status)]: Number(row.n) });
    }

    let reported = 0;
    for (const row of open) {
      const id = Number(row.id);
      const stat = stats.get(`bc:${id}`);
      if (!stat) continue; // hali qabul qiluvchilar yozilmagan
      if ((stat.PENDING ?? 0) > 0) continue; // hali ketmoqda
      const texts = (
        typeof row.texts === 'string' ? JSON.parse(row.texts) : row.texts
      ) as BroadcastTexts;
      const label = (texts.uz?.title || texts.uz?.body || '').slice(0, 60);
      const sent = stat.SENT ?? 0;
      const failed = stat.FAILED ?? 0;
      const skipped = stat.SKIPPED ?? 0;
      await this.notifications.notify([
        {
          userId: Number(row.createdByUserId),
          type: 'BROADCAST_DONE',
          payload: {
            broadcastId: id,
            title: label,
            sent,
            failed,
            skipped,
            total: sent + failed + skipped,
          },
          dedupeKey: `bcdone:${id}`,
        },
      ]);
      this.reported.add(id);
      reported += 1;
    }
    if (this.reported.size > 500) this.reported.clear();
    if (reported > 0)
      this.logger.log(`E’lon yakuni haqida ${reported} ta hisobot yuborildi`);
    return reported;
  }
}
