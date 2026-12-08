import { useState } from 'react';
import { CalendarClock, Paperclip, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { authorizedPost } from '@/lib/auth-session';
import { formatDateTime } from '@/lib/date';

import { broadcastAudienceLabel } from './broadcastRows';
import type { BroadcastRow } from './broadcastRows';

interface Props {
    items: BroadcastRow[];
    /** Ro‘yxat o‘zgargach (bekor qilindi) qayta yuklash. */
    onChanged: () => void;
}

/** Hali yuborilmagan rejalashtirilgan e’lonlar — shu yerning o‘zida bekor qilish mumkin. Bo‘sh bo‘lsa ko‘rinmaydi. */
export function BroadcastScheduled({ items, onChanged }: Props) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [error, setError] = useState('');
    const [cancelingId, setCancelingId] = useState<number | null>(null);

    if (items.length === 0) return null;

    async function cancel(item: BroadcastRow) {
        const ok = await confirm({
            title: t('parentAdmin.broadcast.schedule.cancelTitle'),
            description: t('parentAdmin.broadcast.schedule.cancelText', { when: formatDateTime(item.scheduledAt) }),
            confirmLabel: t('parentAdmin.broadcast.schedule.cancelConfirm'),
            destructive: true,
        });
        if (!ok) return;
        setCancelingId(item.id);
        setError('');
        try {
            await authorizedPost(`/parent-notify/broadcasts/${item.id}/cancel`, {});
            onChanged();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setCancelingId(null);
        }
    }

    return (
        <section aria-labelledby="broadcast-scheduled-title" className="space-y-3 border-t pt-4">
            {dialog}
            <div>
                <h3 id="broadcast-scheduled-title" className="flex items-center gap-2 font-heading text-sm font-bold">
                    <CalendarClock aria-hidden="true" className="size-4 text-warning" />
                    {t('parentAdmin.broadcast.schedule.listTitle')}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">{items.length}</span>
                </h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.schedule.listHint')}</p>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <ul className="space-y-2">
                {items.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-muted/30 p-3">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-sm font-semibold">
                                {t(`parentAdmin.broadcast.types.${item.type}`)}
                                <span className="ml-2 font-normal tabular-nums text-muted-foreground">
                                    {t('parentAdmin.broadcast.schedule.at', { when: formatDateTime(item.scheduledAt) })}
                                </span>
                            </p>
                            <p className="truncate text-xs text-muted-foreground">{item.title || item.preview}</p>
                            <p className="text-xs text-muted-foreground">{broadcastAudienceLabel(item, t)}</p>
                            {item.attachment && (
                                <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                                    <Paperclip aria-hidden="true" className="size-3 shrink-0" />
                                    {t(`parentAdmin.broadcast.kinds.${item.attachment.kind}`)} · {item.attachment.name}
                                </p>
                            )}
                        </div>
                        <Button type="button" size="sm" variant="outline" disabled={cancelingId === item.id} onClick={() => void cancel(item)}>
                            <XCircle aria-hidden="true" />
                            {t('parentAdmin.broadcast.schedule.cancel')}
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
