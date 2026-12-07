import { Eraser, Settings } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { FaceAttempts } from '@/components/parent-notify/FaceAttempts';
import { RecheckBlocked } from '@/components/parent-notify/RecheckBlocked';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatDateTime, formatNumber } from '@/lib/date';
import { useInterval } from '@/hooks/useInterval';
import { authorizedPost } from '@/lib/auth-session';
import { useApiQuery } from '@/hooks/useApiQuery';

export interface BotStatus {
    configured: boolean;
    hasPublicUrl: boolean;
    publicUrl: string | null;
    bot: { username: string | null } | null;
    webhook: { url: string; pending: number; lastError: string | null; lastErrorAt: string | null; lastErrorOld: boolean } | null;
    error: string | null;
    links: { total: number; blocked: number; withPhone: number };
    messagesToday: Record<string, number>;
}

interface SweepStatus {
    state: 'IDLE' | 'RUNNING' | 'DONE';
    total: number;
    done: number;
    skipped: number;
    failed: number;
    finishedAt: string | null;
}

/** Eski pastki klaviaturalarni bir martalik tozalash: boshlash va jarayon holati. */
function KeyboardSweep() {
    const { t } = useTranslation();
    const query = useApiQuery<SweepStatus>('/parent-notify/bot/keyboard-sweep');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const running = query.data?.state === 'RUNNING';
    useInterval(query.retry, running ? 5000 : null);

    async function start() {
        setBusy(true);
        setError('');
        try {
            await authorizedPost('/parent-notify/bot/keyboard-sweep', {});
            query.retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    const s = query.data;
    const processed = s ? s.done + s.skipped + s.failed : 0;
    return (
        <div className="space-y-2 rounded-xl border border-dashed p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="text-sm font-semibold">{t('parentAdmin.bot.sweep.title')}</p>
                    <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.bot.sweep.hint')}</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={busy || running} onClick={() => void start()}>
                    <Eraser aria-hidden="true" />
                    {running ? t('parentAdmin.bot.sweep.running') : t('parentAdmin.bot.sweep.start')}
                </Button>
            </div>
            {s && s.state !== 'IDLE' && (
                <p className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
                    {t('parentAdmin.bot.sweep.progress', { done: formatNumber(processed), total: formatNumber(s.total), failed: formatNumber(s.failed) })}
                    {s.state === 'DONE' && s.finishedAt && ` · ${t('parentAdmin.bot.sweep.finished')}: ${formatDateTime(s.finishedAt)}`}
                </p>
            )}
            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    );
}

/** Telegram bot: holat, webhook, ota-onalar soni va yuz orqali ulash urinishlari. */
export function BotTab({ status }: { status: ReturnType<typeof useApiQuery<BotStatus>> }) {
    const { t } = useTranslation();
    const s = status.data;
    return (
        <div className="space-y-6">
            <Card className="gap-4 p-4 sm:p-5">
                        <h2 className="font-heading text-base font-bold">{t('parentAdmin.bot.title')}</h2>
                        {status.loading && !s ? (
                            <LoadingState rows={2} />
                        ) : status.error && !s ? (
                            <ErrorState message={status.error} onRetry={status.retry} />
                        ) : s ? (
                            <>
                                <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                                    <div>
                                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.bot.token')}</dt>
                                        <dd className="mt-1">
                                            <StatusBadge tone={s.configured ? 'success' : 'danger'}>{s.configured ? t('parentAdmin.bot.configured') : t('parentAdmin.bot.notConfigured')}</StatusBadge>
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.bot.username')}</dt>
                                        <dd className="mt-1 font-medium">{s.bot?.username ? `@${s.bot.username}` : '—'}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.bot.webhook')}</dt>
                                        <dd className="mt-1 text-xs [overflow-wrap:anywhere]">
                                            {s.webhook?.url ? (
                                                <>
                                                    <StatusBadge tone="success">{t('parentAdmin.bot.webhookOn')}</StatusBadge>
                                                    <span className="mt-1 block text-muted-foreground">{s.webhook.url}</span>
                                                </>
                                            ) : (
                                                <StatusBadge tone="warning">{t('parentAdmin.bot.webhookOff')}</StatusBadge>
                                            )}
                                            {s.webhook?.lastError && (
                                                <span
                                                    className={`mt-1 block ${
                                                        s.webhook.lastErrorOld
                                                            ? 'text-muted-foreground'
                                                            : 'text-destructive'
                                                    }`}
                                                >
                                                    {s.webhook.lastError}
                                                    {s.webhook.lastErrorAt && (
                                                        <>
                                                            {' · '}
                                                            {formatDateTime(s.webhook.lastErrorAt)}
                                                            {s.webhook.lastErrorOld &&
                                                                ` · ${t('parentAdmin.bot.webhookErrorOld')}`}
                                                        </>
                                                    )}
                                                </span>
                                            )}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.bot.parents')}</dt>
                                        <dd className="mt-1 font-medium tabular-nums">
                                            {t('parentAdmin.bot.parentsValue', { total: s.links.withPhone, blocked: s.links.blocked })}
                                        </dd>
                                    </div>
                                </dl>
                                {!s.configured && <p className="rounded-xl border border-dashed p-3 text-xs leading-5 text-muted-foreground">{t('parentAdmin.bot.envHint')}</p>}
                                {s.configured && !s.hasPublicUrl && <p className="text-xs text-destructive">{t('parentAdmin.bot.publicUrlHint')}</p>}
                                {s.error && <p className="text-xs text-destructive">{s.error}</p>}
                                <div className="flex flex-wrap items-center gap-3">
                                    <Button asChild variant="outline">
                                        <Link to="/system-settings?tab=telegram">
                                            <Settings aria-hidden="true" />
                                            {t('parentAdmin.bot.settings')}
                                        </Link>
                                    </Button>
                                    <RecheckBlocked blocked={s.links.blocked} onFinished={status.retry} />
                                </div>
                                <KeyboardSweep />
                                <div className="flex flex-wrap items-center gap-3">
                                    <p className="text-xs text-muted-foreground">
                                        {t('parentAdmin.bot.today', {
                                            sent: s.messagesToday.SENT ?? 0,
                                            pending: s.messagesToday.PENDING ?? 0,
                                            failed: (s.messagesToday.FAILED ?? 0) + (s.messagesToday.SKIPPED ?? 0),
                                        })}
                                    </p>
                                </div>
                            </>
                        ) : null}
                    </Card>

            <FaceAttempts />
        </div>
    );
}
