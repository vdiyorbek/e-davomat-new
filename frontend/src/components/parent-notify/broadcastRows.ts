import type { TFunction } from 'i18next';

import type { StatusTone } from '@/components/common/StatusBadge';

/** Serverdagi `GET /parent-notify/broadcasts` qatori: tarix ro‘yxati va «Rejalashtirilgan» bo‘limi uchun umumiy. */
export type BroadcastStatus = 'SCHEDULED' | 'SENDING' | 'DONE' | 'CANCELED';

export interface BroadcastRow {
    id: number;
    type: string;
    title: string | null;
    preview: string;
    attachment: { kind: 'photo' | 'video' | 'document'; name: string; size: number } | null;
    audience: { scope: string };
    audienceName: string;
    createdAt: string;
    /** Rejalashtirilgan yuborish vaqti (UTC ISO) yoki `null` — darhol yuborilgan. */
    scheduledAt: string | null;
    total: number;
    sent: number;
    pending: number;
    failed: number;
    skipped: number;
    status: BroadcastStatus;
}

export const BROADCAST_STATUS_TONE: Record<BroadcastStatus, StatusTone> = {
    SCHEDULED: 'warning',
    SENDING: 'info',
    DONE: 'success',
    CANCELED: 'neutral',
};

export function broadcastAudienceLabel(item: BroadcastRow, t: TFunction): string {
    return item.audience.scope === 'ALL'
        ? t('parentAdmin.broadcast.scopes.ALL')
        : `${t(`parentAdmin.broadcast.scopes.${item.audience.scope}`)}: ${item.audienceName}`;
}

/** Rejalashtirilgan e’lonlar ro‘yxati so‘rovi: eng yaqin yuboriladiganlari birinchi. */
export const SCHEDULED_BROADCASTS_PATH = '/parent-notify/broadcasts?scheduled=1&limit=20';
