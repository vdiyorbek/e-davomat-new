import { useCallback, useEffect, useState } from 'react';
import { Download, Hourglass, Loader2, Trash2, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { formatDate, formatDateTime } from '@/lib/date';
import { deleteExportJob, downloadExportJob, formatBytes, isActive, listExportJobs } from '@/lib/export-jobs';
import type { ExportJob, ExportJobStatus } from '@/lib/export-jobs';

const TONE: Record<ExportJobStatus, StatusTone> = {
    QUEUED: 'neutral',
    RUNNING: 'primary',
    DONE: 'success',
    FAILED: 'danger',
    CANCELED: 'neutral',
};

/** Eksport topshiriqlari tarixi: holat, jarayon, yuklab olish. Faol topshiriq bo‘lsa o‘zi yangilanadi. */
export function ExportHistory({ visible }: { visible: boolean }) {
    const { t } = useTranslation();
    const [items, setItems] = useState<ExportJob[] | null>(null);
    const [error, setError] = useState('');
    const [busyId, setBusyId] = useState<number | null>(null);

    const load = useCallback(async (signal?: AbortSignal) => {
        try {
            const result = await listExportJobs(signal);
            setItems(result.items);
            setError('');
        } catch (cause: unknown) {
            if (!signal?.aborted) setError(cause instanceof Error ? cause.message : t('attendance.loadFailed'));
        }
    }, [t]);

    const hasActive = items?.some(isActive) ?? false;

    useEffect(() => {
        if (!visible) return;
        const controller = new AbortController();
        const refresh = () =>
            listExportJobs(controller.signal)
                .then((result) => {
                    setItems(result.items);
                    setError('');
                })
                .catch((cause: unknown) => {
                    if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('attendance.loadFailed'));
                });
        void refresh();
        const timer = hasActive ? window.setInterval(() => void refresh(), 2500) : undefined;
        return () => {
            controller.abort();
            if (timer) window.clearInterval(timer);
        };
    }, [visible, hasActive, t]);

    async function act(job: ExportJob, action: 'download' | 'remove') {
        setBusyId(job.id);
        setError('');
        try {
            if (action === 'download') await downloadExportJob(job);
            else {
                await deleteExportJob(job.id);
                await load();
            }
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('attendance.exportFailed'));
        } finally {
            setBusyId(null);
        }
    }

    if (items === null) {
        return (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                {t('attendance.loading')}
            </p>
        );
    }

    if (items.length === 0) {
        return (
            <div className="py-8 text-center">
                <Hourglass aria-hidden="true" className="mx-auto mb-2 size-6 text-muted-foreground" />
                <p className="text-sm font-semibold">{t('attendance.exportRange.historyEmpty')}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('attendance.exportRange.historyEmptyHint')}</p>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            <ul className="space-y-2">
                {items.map((job) => {
                    const percent = job.totalRows ? Math.min(100, Math.round((job.progressRows / job.totalRows) * 100)) : 0;
                    const period = job.from && job.to && job.from !== job.to ? `${formatDate(job.from)} — ${formatDate(job.to)}` : formatDate(job.from ?? '');
                    const filterCount = Object.values(job.filters).filter((value) => value !== null && value !== '').length;
                    return (
                        <li key={job.id} className="space-y-2 rounded-xl border p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold">
                                        {t(job.membershipType === 'TEACHER' ? 'attendance.exportRange.teachers' : 'attendance.exportRange.students')}
                                        {' · '}
                                        {t(job.kind === 'SUMMARY' ? 'attendance.exportRange.format_summary_short' : 'attendance.exportRange.format_rows_short')}
                                    </p>
                                    <p className="text-xs text-muted-foreground tabular-nums">
                                        {period}
                                        {filterCount > 0 && ` · ${t('attendance.exportRange.filtersCount', { count: filterCount })}`}
                                    </p>
                                </div>
                                <StatusBadge tone={TONE[job.status]}>{t(`attendance.exportRange.state.${job.status}`)}</StatusBadge>
                            </div>

                            {isActive(job) && (
                                <div className="space-y-1">
                                    <Progress value={job.status === 'QUEUED' ? 0 : percent} aria-label={t('attendance.exportRange.state.RUNNING')} />
                                    <p className="text-xs text-muted-foreground tabular-nums">
                                        {job.status === 'QUEUED'
                                            ? t('attendance.exportRange.queued')
                                            : job.totalRows
                                              ? t('attendance.exportRange.progress', { done: job.progressRows, total: job.totalRows, percent })
                                              : t('attendance.exportRange.state.RUNNING')}
                                    </p>
                                </div>
                            )}

                            {job.status === 'FAILED' && job.error && (
                                <p className="flex items-start gap-1.5 text-xs text-destructive">
                                    <XCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                                    {job.error}
                                </p>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs text-muted-foreground tabular-nums">
                                    {formatDateTime(job.createdAt)}
                                    {job.status === 'DONE' && ` · ${formatBytes(job.fileSize)}`}
                                    {job.status === 'DONE' && job.expiresAt && ` · ${t('attendance.exportRange.expires', { date: formatDate(job.expiresAt.slice(0, 10)) })}`}
                                </p>
                                <div className="flex gap-2">
                                    {job.status === 'DONE' && (
                                        <Button type="button" size="sm" disabled={busyId === job.id} onClick={() => void act(job, 'download')}>
                                            {busyId === job.id ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" />}
                                            {t('attendance.exportRange.download')}
                                        </Button>
                                    )}
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busyId === job.id}
                                        onClick={() => void act(job, 'remove')}
                                        aria-label={isActive(job) ? t('attendance.exportRange.stop') : t('common.delete')}
                                    >
                                        <Trash2 aria-hidden="true" />
                                        {isActive(job) ? t('attendance.exportRange.stop') : t('common.delete')}
                                    </Button>
                                </div>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
