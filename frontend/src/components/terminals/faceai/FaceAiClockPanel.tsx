import { useState } from 'react';
import { Clock3, Loader2, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { ErrorState, LoadingState } from '@/components/common/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useApiQuery } from '@/hooks/useApiQuery';
import { ApiError } from '@/lib/api';
import { APP_TIME_ZONE } from '@/lib/date';
import { syncFaceAiClock } from '@/lib/terminals-api';
import type { FaceAiClockReading, FaceAiClockSyncResult } from '@/lib/terminals-api';
import type { Terminal } from '@/types/terminal';

import { Stat } from './FaceAiStat';

/** Server ham shu chegaradan katta farqni alohida tasdiqsiz yozmaydi. */
const LARGE_DRIFT_SECONDS = 600;

const TONE: Record<FaceAiClockReading['status'], StatusTone> = {
    SYNCED: 'success',
    WARNING: 'warning',
    CRITICAL: 'danger',
};

/** `06.12.2026 15:00:12` (Toshkent vaqti, soniyagacha: farqni ko‘rish uchun). */
function formatClock(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: APP_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
    return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/**
 * FaceAI kamerasi soati: server soati bilan farq va bir tugmali sinxronlash. Voqealar vaqti kamera soatidan
 * olinadi, shuning uchun noto‘g‘ri soat davomatni buzadi.
 */
export function FaceAiClockPanel({ terminal, canManage }: { terminal: Terminal; canManage: boolean }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const clock = useApiQuery<FaceAiClockReading>(`/terminals/${terminal.id}/faceai/time`, { timeoutMs: 30_000 });
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<FaceAiClockSyncResult | null>(null);
    const [error, setError] = useState('');

    const reading = clock.data;
    const checking = clock.loading || clock.refreshing;

    function duration(seconds: number): string {
        const abs = Math.abs(seconds);
        if (abs < 60) return t('terminals.faceDialog.clock.units.seconds', { count: abs });
        if (abs < 3600) return t('terminals.faceDialog.clock.units.minutes', { count: Math.round(abs / 60) });
        if (abs < 86_400) {
            const hours = Math.floor(abs / 3600);
            const minutes = Math.round((abs % 3600) / 60);
            const hoursText = t('terminals.faceDialog.clock.units.hours', { count: hours });
            return minutes ? `${hoursText} ${t('terminals.faceDialog.clock.units.minutes', { count: minutes })}` : hoursText;
        }
        return t('terminals.faceDialog.clock.units.days', { count: Math.round(abs / 86_400) });
    }

    function drift(seconds: number): string {
        const value = duration(seconds);
        return seconds < 0 ? t('terminals.faceDialog.clock.behind', { value }) : t('terminals.faceDialog.clock.ahead', { value });
    }

    function largeDescription(current: FaceAiClockReading | null | undefined, fallback: string): string {
        if (!current) return fallback;
        const base = t('terminals.faceDialog.clock.confirmLarge', { drift: drift(current.driftSeconds) });
        return current.offsetLikeMinutes === null
            ? base
            : `${base} ${t('terminals.faceDialog.clock.confirmOffset', { hours: Math.abs(current.offsetLikeMinutes) / 60 })}`;
    }

    async function run(acceptLargeDrift: boolean) {
        setBusy(true);
        setError('');
        try {
            const outcome = await syncFaceAiClock(terminal.id, acceptLargeDrift);
            setResult(outcome);
            clock.retry();
        } finally {
            setBusy(false);
        }
    }

    async function sync() {
        if (busy) return;
        setResult(null);
        setError('');
        const confirmOptions = {
            title: t('terminals.faceDialog.clock.confirmTitle'),
            confirmLabel: t('terminals.faceDialog.clock.confirmButton'),
            destructive: true,
        };
        try {
            // Katta farq ma’lum bo‘lsa, avval so‘raymiz (server baribir tasdiqsiz yozmaydi).
            if (reading && Math.abs(reading.driftSeconds) > LARGE_DRIFT_SECONDS) {
                if (!(await confirm({ ...confirmOptions, description: largeDescription(reading, '') }))) return;
                await run(true);
                return;
            }
            await run(false);
        } catch (caught: unknown) {
            if (caught instanceof ApiError && caught.code === 'LARGE_DRIFT') {
                // Ko‘rsatkich eskirgan bo‘lishi mumkin: server xabari bilan qayta so‘raymiz.
                if (!(await confirm({ ...confirmOptions, description: largeDescription(reading, caught.message) }))) return;
                try {
                    await run(true);
                } catch (second: unknown) {
                    setError(second instanceof Error ? second.message : t('terminals.faceDialog.clock.syncFailed'));
                }
                return;
            }
            setError(caught instanceof Error ? caught.message : t('terminals.faceDialog.clock.syncFailed'));
        }
    }

    function resultText(outcome: FaceAiClockSyncResult): string {
        if (outcome.outcome === 'in_sync') return t('terminals.faceDialog.clock.result.inSync');
        if (outcome.outcome === 'synced') {
            const base = t('terminals.faceDialog.clock.result.synced', { before: drift(outcome.before.driftSeconds) });
            return outcome.before.offsetLikeMinutes === null ? base : `${base} ${t('terminals.faceDialog.clock.result.checkScreen')}`;
        }
        return outcome.after
            ? t('terminals.faceDialog.clock.result.unverified', { after: drift(outcome.after.driftSeconds) })
            : t('terminals.faceDialog.clock.result.unverifiedNoRead');
    }

    return (
        <section className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <Clock3 aria-hidden="true" className="size-4 text-muted-foreground" />
                        {t('terminals.faceDialog.clock.title')}
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t('terminals.faceDialog.clock.hint')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={checking || busy} onClick={clock.retry}>
                        <RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} />
                        {t('terminals.faceDialog.clock.refresh')}
                    </Button>
                    {canManage && (
                        <Button type="button" size="sm" disabled={busy || checking || !reading} onClick={() => void sync()}>
                            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Clock3 aria-hidden="true" />}
                            {t('terminals.faceDialog.clock.sync')}
                        </Button>
                    )}
                </div>
            </div>

            {clock.loading ? (
                <LoadingState rows={1} />
            ) : clock.error || !reading ? (
                <ErrorState message={clock.error || t('terminals.faceDialog.clock.failed')} onRetry={clock.retry} />
            ) : (
                <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <Stat label={t('terminals.faceDialog.clock.camera')} value={<span className="text-base">{formatClock(reading.cameraTime)}</span>} />
                        <Stat label={t('terminals.faceDialog.clock.server')} value={<span className="text-base">{formatClock(reading.serverTime)}</span>} />
                        <Stat
                            label={t('terminals.faceDialog.clock.drift')}
                            value={
                                <StatusBadge tone={TONE[reading.status]}>
                                    {reading.status === 'SYNCED' ? t('terminals.faceDialog.clock.inSync') : drift(reading.driftSeconds)}
                                </StatusBadge>
                            }
                            hint={t('terminals.faceDialog.clock.roundTrip', { ms: reading.roundTripMs })}
                        />
                    </div>
                    {reading.eventsRejected && (
                        <Alert variant="destructive">
                            <AlertDescription>{t('terminals.faceDialog.clock.eventsRejected')}</AlertDescription>
                        </Alert>
                    )}
                    {reading.offsetLikeMinutes !== null && (
                        <Alert>
                            <AlertDescription>
                                {t('terminals.faceDialog.clock.offsetLike', { hours: Math.abs(reading.offsetLikeMinutes) / 60 })}
                            </AlertDescription>
                        </Alert>
                    )}
                </>
            )}

            {result && (
                <Alert variant={result.outcome === 'unverified' ? 'destructive' : 'default'} role="status">
                    <AlertDescription>{resultText(result)}</AlertDescription>
                </Alert>
            )}
            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {dialog}
        </section>
    );
}
