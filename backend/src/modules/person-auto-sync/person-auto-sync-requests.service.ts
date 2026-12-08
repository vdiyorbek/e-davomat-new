import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { SettingsService } from '../system-settings/settings.service';
import { PersonAutoSyncReason } from './person-auto-sync-request.entity';
import { tashkentDate } from './person-auto-sync.rules';

/**
 * Takroriy so‘rovlar birlashadi: `REFRESH` `ENSURE` dan kuchli, `version` har safar oshadi.
 * Ustun nomlari jadval nomi bilan yoziladi: `INSERT ... SELECT` dagi jadvallarda ham `updatedAt`
 * kabi ustunlar bor — nomi aniq ko‘rsatilmasa MySQL «ambiguous» xatosini beradi.
 */
export const UPSERT_REQUEST_SQL = `ON DUPLICATE KEY UPDATE
  person_auto_sync_requests.reason = CASE
    WHEN person_auto_sync_requests.reason = 'REFRESH' OR VALUES(reason) = 'REFRESH' THEN 'REFRESH'
    ELSE 'ENSURE'
  END,
  person_auto_sync_requests.version = person_auto_sync_requests.version + 1,
  person_auto_sync_requests.updatedAt = CURRENT_TIMESTAMP(3)`;

/**
 * Avto-yuklash so‘rovlarini yozadi. Asosiy jarayonni (rasm yuklash, a’zolik yaratish)
 * hech qachon buzmaydi: xato bo‘lsa faqat logga yoziladi.
 */
@Injectable()
export class PersonAutoSyncRequestsService {
  private readonly logger = new Logger(PersonAutoSyncRequestsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
  ) {}

  /** Rasm yuklandi/almashdi: FaceAI kamerasida yozuv yangilanadi. */
  requestRefresh(personId: number): Promise<void> {
    return this.request(personId, PersonAutoSyncReason.REFRESH);
  }

  /** Shaxs maktabga qo‘shildi/ko‘chirildi: terminalda bo‘lmasa yuklanadi. */
  requestEnsure(personId: number): Promise<void> {
    return this.request(personId, PersonAutoSyncReason.ENSURE);
  }

  /**
   * Faqat shaxsning rasmi bor, o‘chirilmagan, faol a’zoligi bor va maktabida avto-yuklash
   * yoqilgan terminal bor bo‘lsagina qator yoziladi — shuning uchun jadval ortiqcha to‘lmaydi.
   */
  private async request(
    personId: number,
    reason: PersonAutoSyncReason,
  ): Promise<void> {
    try {
      if (!this.settings.getBool('autoPersonSyncEnabled')) return;

      if (!Number.isSafeInteger(personId) || personId <= 0) return;

      const today = tashkentDate();

      await this.dataSource.query(
        `INSERT INTO person_auto_sync_requests (personId, reason)
         SELECT DISTINCT p.id, ?
           FROM persons p
           INNER JOIN school_memberships m
             ON m.personId = p.id
            AND m.startDate <= ?
            AND (m.endDate IS NULL OR m.endDate > ?)
           INNER JOIN terminals t
             ON t.schoolId = m.schoolId
            AND t.autoPersonSync = 1
            AND t.isActive = 1
            AND t.archivedAt IS NULL
          WHERE p.id = ?
            AND p.photoUrl IS NOT NULL AND p.photoUrl <> ''
            AND p.deletedAt IS NULL
         ${UPSERT_REQUEST_SQL}`,
        [reason, today, today, personId],
      );
    } catch (error) {
      this.logger.warn(
        `Avto-yuklash so‘rovi yozilmadi (shaxs #${personId}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
