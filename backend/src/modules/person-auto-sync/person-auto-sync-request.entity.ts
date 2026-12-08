import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Nima uchun shaxs avto-yuklashga qo‘yildi.
 *  - `REFRESH` — rasm yuklandi/almashdi yoki oldingi urinish muvaffaqiyatsiz bo‘ldi:
 *    FaceAI kamerasida yozuv qayta yoziladi;
 *  - `ENSURE`  — shaxs maktabga qo‘shildi/ko‘chirildi/a’zoligi boshlandi:
 *    terminalda yo‘q bo‘lsagina yuklanadi.
 */
export enum PersonAutoSyncReason {
  REFRESH = 'REFRESH',
  ENSURE = 'ENSURE',
}

/**
 * «Shu shaxsni terminallarga yuklab qo‘y» so‘rovlari (outbox).
 * Har shaxs uchun bitta qator: takroriy so‘rovlar birlashadi (`version` oshadi),
 * qayta ishlash ~10 soniya kechiktiriladi (rasm ketma-ket almashsa bir marta yuklanadi).
 * Qator qayta ishlangach o‘chiriladi.
 */
@Entity('person_auto_sync_requests')
@Index('IDX_pasr_updated', ['updatedAt'])
export class PersonAutoSyncRequest {
  @PrimaryColumn({ type: 'int', unsigned: true })
  personId!: number;

  @Column({
    type: 'varchar',
    length: 10,
    default: PersonAutoSyncReason.ENSURE,
  })
  reason!: PersonAutoSyncReason;

  /** Har yangi so‘rovda 1 ga oshadi: qayta ishlash paytida kelgan so‘rov yo‘qolmasligi uchun. */
  @Column({ type: 'int', unsigned: true, default: 1 })
  version!: number;

  @CreateDateColumn({
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt!: Date;
}
