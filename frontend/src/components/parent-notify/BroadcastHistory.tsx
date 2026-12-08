import { useState } from 'react';
import { Paperclip, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';
import { authorizedPost } from '@/lib/auth-session';
import { formatDateTime, formatNumber } from '@/lib/date';

import { BROADCAST_STATUS_TONE, broadcastAudienceLabel } from './broadcastRows';
import type { BroadcastRow } from './broadcastRows';

/** Bosh administrator yuborgan xabarlar tarixi va holati. */
export function BroadcastHistory() {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [limit, setLimit] = useState(10);
    const history = useApiQuery<BroadcastRow[]>(`/parent-notify/broadcasts?limit=${limit}`);
    const [error, setError] = useState('');

    // Yuborilayotgan xabar bo‘lsa, holat har 8 soniyada, rejalashtirilgani bo‘lsa har 30 soniyada yangilanadi.
    const sending = (history.data ?? []).some((item) => item.status === 'SENDING');
    const waiting = (history.data ?? []).some((item) => item.status === 'SCHEDULED');
    useInterval(history.retry, sending ? 8000 : waiting ? 30_000 : null);

    async function cancel(item: BroadcastRow) {
        const scheduled = item.status === 'SCHEDULED';
        const ok = await confirm({
            title: t(scheduled ? 'parentAdmin.broadcast.schedule.cancelTitle' : 'parentAdmin.broadcast.cancelTitle'),
            description: scheduled
                ? t('parentAdmin.broadcast.schedule.cancelText', { when: formatDateTime(item.scheduledAt) })
                : t('parentAdmin.broadcast.cancelText', { count: formatNumber(item.pending) }),
            confirmLabel: t(scheduled ? 'parentAdmin.broadcast.schedule.cancelConfirm' : 'parentAdmin.broadcast.cancel'),
        });
        if (!ok) return;
        try {
            await authorizedPost(`/parent-notify/broadcasts/${item.id}/cancel`, {});
            history.retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        }
    }


    return (
        <Card className="gap-4 p-4 sm:p-5">
            {dialog}
            <h2 className="font-heading text-base font-bold">{t('parentAdmin.broadcast.history')}</h2>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="space-y-2">
                {history.data && history.data.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('parentAdmin.broadcast.historyEmpty')}</p>
                ) : (
                    <div className="overflow-x-auto rounded-xl border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="pl-4">{t('parentAdmin.broadcast.type')}</TableHead>
                                    <TableHead>{t('parentAdmin.broadcast.audience')}</TableHead>
                                    <TableHead>{t('parentAdmin.broadcast.progress')}</TableHead>
                                    <TableHead>{t('parentAdmin.broadcast.statusLabel')}</TableHead>
                                    <TableHead className="pr-4" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {(history.data ?? []).map((item) => (
                                    <TableRow key={item.id}>
                                        <TableCell className="max-w-72 pl-4">
                                            <p className="font-semibold">{t(`parentAdmin.broadcast.types.${item.type}`)}</p>
                                            <p className="truncate text-xs text-muted-foreground">{item.title || item.preview}</p>
                                            {item.attachment && (
                                                <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                                                    <Paperclip aria-hidden="true" className="size-3 shrink-0" />
                                                    {t(`parentAdmin.broadcast.kinds.${item.attachment.kind}`)} · {item.attachment.name}
                                                </p>
                                            )}
                                            <p className="text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</p>
                                            {item.scheduledAt && (
                                                <p className="text-xs font-medium text-muted-foreground tabular-nums">
                                                    {t(item.status === 'SCHEDULED' ? 'parentAdmin.broadcast.schedule.at' : 'parentAdmin.broadcast.schedule.wasAt', {
                                                        when: formatDateTime(item.scheduledAt),
                                                    })}
                                                </p>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-sm">{broadcastAudienceLabel(item, t)}</TableCell>
                                        <TableCell className="text-sm whitespace-nowrap">
                                            {item.status === 'SCHEDULED' ? '—' : `${formatNumber(item.sent)} / ${formatNumber(item.total)}`}
                                            {item.failed > 0 && (
                                                <span className="ml-1 text-xs text-destructive">
                                                    ({t('parentAdmin.broadcast.failedCount', { count: item.failed })})
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge tone={BROADCAST_STATUS_TONE[item.status]}>{t(`parentAdmin.broadcast.status.${item.status}`)}</StatusBadge>
                                        </TableCell>
                                        <TableCell className="pr-4 text-right">
                                            {(item.status === 'SENDING' || item.status === 'SCHEDULED') && (
                                                <Button type="button" size="sm" variant="outline" onClick={() => void cancel(item)}>
                                                    <XCircle aria-hidden="true" />
                                                    {t('parentAdmin.broadcast.cancel')}
                                                </Button>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
                {history.data && history.data.length >= limit && limit < 100 && (
                    <div className="flex justify-center pt-1">
                        <Button type="button" variant="outline" size="sm" onClick={() => setLimit((value) => Math.min(value + 10, 100))}>
                            {t('parentAdmin.broadcast.more')}
                        </Button>
                    </div>
                )}
            </div>
        </Card>
    );
}
