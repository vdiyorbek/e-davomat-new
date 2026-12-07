import { useCallback, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, Send, ShieldAlert, Users, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ErrorState, LoadingState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { BroadcastHistory } from '@/components/parent-notify/BroadcastHistory';
import { duration, reasonKey } from '@/components/parent-notify/messageFormat';
import { ParentMessageLog } from '@/components/parent-notify/ParentMessageLog';
import { useApiQuery } from '@/hooks/useApiQuery';
import { APP_TIME_ZONE, formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';

interface Overview {
    from: string;
    to: string;
    totals: Record<'SENT' | 'PENDING' | 'FAILED' | 'SKIPPED', number>;
    byKind: Record<string, Record<'SENT' | 'PENDING' | 'FAILED' | 'SKIPPED', number>>;
    hours: ({ hour: number } & Record<'SENT' | 'PENDING' | 'FAILED' | 'SKIPPED', number>)[];
    reasons: { status: string; reason: string; count: number }[];
    pending: { total: number; due: number; overdueMinutes: number };
    parentsReached: number;
    blockedParents: number;
    latency: { avgSeconds: number; maxSeconds: number };
}

type Status = 'SENT' | 'PENDING' | 'FAILED' | 'SKIPPED';
const STATUSES: Status[] = ['SENT', 'PENDING', 'SKIPPED', 'FAILED'];
const BAR: Record<Status, string> = { SENT: 'bg-success', PENDING: 'bg-info', SKIPPED: 'bg-warning', FAILED: 'bg-destructive' };
const KIND_ORDER = ['ARRIVED', 'LEFT', 'ABSENT', 'EXCUSE', 'BROADCAST'];

interface Focus {
    status?: string;
    kind?: string;
    reason?: string;
}

/** Toshkent bo‘yicha kun (YYYY-MM-DD), `offset` kun oldin. */
function dayKey(offset: number): string {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - offset * 86_400_000));
    return parts;
}

type Period = 'today' | 'yesterday' | 'week';

function Kpi({ icon, label, value, hint, tone, onClick }: { icon: React.ReactNode; label: string; value: string; hint: string; tone: string; onClick?: () => void }) {
    const body = (
        <>
            <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', tone)} aria-hidden="true">
                {icon}
            </span>
            <span className="min-w-0 text-left">
                <span className="block text-xs text-muted-foreground">{label}</span>
                <span className="block font-heading text-2xl font-bold tabular-nums leading-tight">{value}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
            </span>
        </>
    );
    const cls = 'flex items-center gap-3 rounded-2xl border bg-card p-4 text-left transition-colors';
    return onClick ? (
        <button type="button" onClick={onClick} className={cn(cls, 'hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring')}>
            {body}
        </button>
    ) : (
        <div className={cls}>{body}</div>
    );
}

/** Jurnal sahifasi: holat xulosasi, muammolar, soatlar kesimi, sabablar va to‘liq xabarlar ro‘yxati. */
export function ParentJournal() {
    const { t } = useTranslation();
    const [period, setPeriod] = useState<Period>('today');
    const [focus, setFocus] = useState<Focus>({});
    const [focusKey, setFocusKey] = useState(0);

    const from = period === 'today' ? dayKey(0) : period === 'yesterday' ? dayKey(1) : dayKey(6);
    const to = period === 'week' ? dayKey(0) : from;
    const overview = useApiQuery<Overview>(`/parent-notify/messages/overview?from=${from}&to=${to}`);
    const data = overview.data;

    const open = useCallback((next: Focus) => {
        setFocus(next);
        setFocusKey((value) => value + 1);
        requestAnimationFrame(() => document.getElementById('parent-journal-log')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }, []);

    const total = data ? STATUSES.reduce((sum, key) => sum + data.totals[key], 0) : 0;
    const settled = data ? data.totals.SENT + data.totals.FAILED + data.totals.SKIPPED : 0;

    // Administrator e’tibor berishi kerak bo‘lgan holatlar.
    const issues: { level: 'danger' | 'warn'; text: string; action?: () => void }[] = [];
    if (data) {
        if (data.pending.overdueMinutes >= 5)
            issues.push({
                level: data.pending.overdueMinutes >= 15 ? 'danger' : 'warn',
                text: t('parentAdmin.journal.issues.overdue', { count: data.pending.due, minutes: data.pending.overdueMinutes }),
                action: () => open({ status: 'PENDING' }),
            });
        if (data.totals.FAILED > 0) issues.push({ level: 'danger', text: t('parentAdmin.journal.issues.failed', { count: data.totals.FAILED }), action: () => open({ status: 'FAILED' }) });
        if (data.latency.avgSeconds >= 120) issues.push({ level: 'warn', text: t('parentAdmin.journal.issues.slow', { time: duration(data.latency.avgSeconds * 1000, t) }) });
        if (data.blockedParents > 0) issues.push({ level: 'warn', text: t('parentAdmin.journal.issues.blocked', { count: data.blockedParents }) });
    }
    const level = issues.some((item) => item.level === 'danger') ? 'danger' : issues.length > 0 ? 'warn' : 'ok';

    const hours = data?.hours ?? [];
    const active = hours.filter((slot) => STATUSES.some((key) => slot[key] > 0)).map((slot) => slot.hour);
    const firstHour = Math.min(6, ...(active.length ? active : [6]));
    const lastHour = Math.max(21, ...(active.length ? active : [21]));
    const visible = hours.filter((slot) => slot.hour >= firstHour && slot.hour <= lastHour);
    const peak = Math.max(1, ...visible.map((slot) => STATUSES.reduce((sum, key) => sum + slot[key], 0)));
    const kinds = data ? KIND_ORDER.filter((kind) => data.byKind[kind]) : [];
    const reasons = data?.reasons ?? [];
    const reasonMax = Math.max(1, ...reasons.map((item) => item.count));

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-heading text-lg font-bold">{t('parentAdmin.journal.title')}</h2>
                <div className="inline-flex rounded-xl border bg-muted/30 p-1" role="group" aria-label={t('parentAdmin.journal.period')}>
                    {(['today', 'yesterday', 'week'] as Period[]).map((key) => (
                        <Button key={key} type="button" size="sm" variant={period === key ? 'default' : 'ghost'} aria-pressed={period === key} onClick={() => { setPeriod(key); setFocus({}); setFocusKey((value) => value + 1); }}>
                            {t(`parentAdmin.journal.periods.${key}`)}
                        </Button>
                    ))}
                </div>
            </div>

            {overview.loading && !data && <LoadingState rows={4} />}
            {overview.error && !data && <ErrorState message={overview.error} onRetry={overview.retry} />}

            {data && (
                <>
                    <Card className={cn('gap-3 border-2 p-4 sm:p-5', level === 'ok' && 'border-success/40 bg-success/5', level === 'warn' && 'border-warning/50 bg-warning/5', level === 'danger' && 'border-destructive/50 bg-destructive/5')}>
                        <div className="flex items-center gap-3">
                            {level === 'ok' ? <CheckCircle2 aria-hidden="true" className="size-7 text-success" /> : level === 'warn' ? <AlertTriangle aria-hidden="true" className="size-7 text-warning" /> : <ShieldAlert aria-hidden="true" className="size-7 text-destructive" />}
                            <div>
                                <p className="font-heading text-base font-bold">{t(`parentAdmin.journal.health.${level}`)}</p>
                                <p className="text-xs text-muted-foreground">
                                    {level === 'ok' ? t('parentAdmin.journal.health.okHint') : t('parentAdmin.journal.health.issuesHint', { count: issues.length })}
                                </p>
                            </div>
                        </div>
                        {issues.length > 0 && (
                            <ul className="space-y-2">
                                {issues.map((item) => (
                                    <li key={item.text} className="flex flex-wrap items-center gap-2 rounded-xl bg-background/70 px-3 py-2 text-sm">
                                        <span className={cn('size-2 shrink-0 rounded-full', item.level === 'danger' ? 'bg-destructive' : 'bg-warning')} aria-hidden="true" />
                                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.text}</span>
                                        {item.action && (
                                            <Button type="button" size="sm" variant="outline" onClick={item.action}>
                                                {t('parentAdmin.journal.show')}
                                            </Button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>

                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <Kpi
                            icon={<Send className="size-4" />}
                            tone="bg-success/15 text-success"
                            label={t('parentAdmin.messages.statuses.SENT')}
                            value={formatNumber(data.totals.SENT)}
                            hint={settled > 0 ? t('parentAdmin.journal.kpi.sentHint', { percent: Math.round((data.totals.SENT / settled) * 100) }) : t('parentAdmin.journal.kpi.none')}
                            onClick={() => open({ status: 'SENT' })}
                        />
                        <Kpi
                            icon={<Clock3 className="size-4" />}
                            tone="bg-info/15 text-info"
                            label={t('parentAdmin.messages.statuses.PENDING')}
                            value={formatNumber(data.pending.total)}
                            hint={t('parentAdmin.journal.kpi.pendingHint', { due: data.pending.due })}
                            onClick={() => open({ status: 'PENDING' })}
                        />
                        <Kpi
                            icon={<AlertTriangle className="size-4" />}
                            tone="bg-warning/15 text-warning"
                            label={t('parentAdmin.messages.statuses.SKIPPED')}
                            value={formatNumber(data.totals.SKIPPED)}
                            hint={t('parentAdmin.journal.kpi.skippedHint')}
                            onClick={() => open({ status: 'SKIPPED' })}
                        />
                        <Kpi
                            icon={<XCircle className="size-4" />}
                            tone="bg-destructive/15 text-destructive"
                            label={t('parentAdmin.messages.statuses.FAILED')}
                            value={formatNumber(data.totals.FAILED)}
                            hint={t('parentAdmin.journal.kpi.failedHint')}
                            onClick={() => open({ status: 'FAILED' })}
                        />
                        <Kpi icon={<Users className="size-4" />} tone="bg-primary/15 text-primary" label={t('parentAdmin.journal.kpi.parents')} value={formatNumber(data.parentsReached)} hint={t('parentAdmin.journal.kpi.parentsHint')} />
                    </div>

                    <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
                        <Card className="gap-3 p-4 sm:p-5">
                            <div>
                                <h3 className="font-heading text-base font-bold">{t('parentAdmin.journal.hours.title')}</h3>
                                <p className="text-xs text-muted-foreground">{t('parentAdmin.journal.hours.hint')}</p>
                            </div>
                            {total === 0 ? (
                                <p className="py-8 text-center text-sm text-muted-foreground">{t('parentAdmin.journal.empty')}</p>
                            ) : (
                                <div className="flex h-44 items-end gap-1" role="img" aria-label={t('parentAdmin.journal.hours.title')}>
                                    {visible.map((slot) => {
                                        const sum = STATUSES.reduce((acc, key) => acc + slot[key], 0);
                                        const label = `${String(slot.hour).padStart(2, '0')}:00 — ${STATUSES.map((key) => `${t(`parentAdmin.messages.statuses.${key}`)}: ${slot[key]}`).join(', ')}`;
                                        return (
                                            <div key={slot.hour} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={label}>
                                                <div className="flex w-full flex-col-reverse gap-0.5" style={{ height: `${(sum / peak) * 88}%` }}>
                                                    {STATUSES.map((key) =>
                                                        slot[key] > 0 ? <span key={key} className={cn('w-full rounded-sm first:rounded-b-md last:rounded-t-md', BAR[key])} style={{ flexGrow: slot[key], minHeight: 2 }} /> : null,
                                                    )}
                                                </div>
                                                <span className="text-[10px] tabular-nums text-muted-foreground">{slot.hour % 2 === 0 ? String(slot.hour).padStart(2, '0') : ' '}</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                {STATUSES.map((key) => (
                                    <li key={key} className="flex items-center gap-1.5">
                                        <span className={cn('size-2.5 rounded-sm', BAR[key])} aria-hidden="true" />
                                        {t(`parentAdmin.messages.statuses.${key}`)}
                                    </li>
                                ))}
                            </ul>
                            {data.latency.maxSeconds > 0 && (
                                <p className="text-xs text-muted-foreground">
                                    {t('parentAdmin.journal.latency', { avg: duration(data.latency.avgSeconds * 1000, t), max: duration(data.latency.maxSeconds * 1000, t) })}
                                </p>
                            )}
                        </Card>

                        <Card className="gap-3 p-4 sm:p-5">
                            <h3 className="font-heading text-base font-bold">{t('parentAdmin.journal.kinds')}</h3>
                            {kinds.length === 0 && <p className="text-sm text-muted-foreground">{t('parentAdmin.journal.empty')}</p>}
                            <ul className="space-y-3">
                                {kinds.map((kind) => {
                                    const row = data.byKind[kind] ?? { SENT: 0, PENDING: 0, FAILED: 0, SKIPPED: 0 };
                                    const sum = STATUSES.reduce((acc, key) => acc + row[key], 0);
                                    return (
                                        <li key={kind}>
                                            <button type="button" className="block w-full text-left" onClick={() => open({ kind })}>
                                                <span className="flex items-baseline justify-between gap-2 text-sm">
                                                    <span className="font-medium">{t(`parentAdmin.messages.kinds.${kind}`)}</span>
                                                    <span className="text-xs tabular-nums text-muted-foreground">
                                                        {formatNumber(row.SENT)} / {formatNumber(sum)}
                                                    </span>
                                                </span>
                                                <span className="mt-1 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
                                                    {STATUSES.map((key) => (row[key] > 0 ? <span key={key} className={BAR[key]} style={{ width: `${(row[key] / sum) * 100}%` }} /> : null))}
                                                </span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </Card>
                    </div>

                    <Card className="gap-3 p-4 sm:p-5">
                        <div>
                            <h3 className="font-heading text-base font-bold">{t('parentAdmin.journal.reasons.title')}</h3>
                            <p className="text-xs text-muted-foreground">{t('parentAdmin.journal.reasons.hint')}</p>
                        </div>
                        {reasons.length === 0 ? (
                            <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
                                {t('parentAdmin.journal.reasons.none')}
                            </p>
                        ) : (
                            <ul className="space-y-2">
                                {reasons.map((item) => {
                                    const key = reasonKey(item.reason);
                                    return (
                                        <li key={`${item.status}:${item.reason}`}>
                                            <button type="button" onClick={() => open({ status: item.status, reason: item.reason })} className="grid w-full gap-1 rounded-xl border px-3 py-2 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring sm:grid-cols-[1fr_auto] sm:items-center">
                                                <span className="min-w-0">
                                                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                                        <span className={cn('size-2 rounded-full', item.status === 'FAILED' ? 'bg-destructive' : 'bg-warning')} aria-hidden="true" />
                                                        {key ? t(`parentAdmin.messages.reasonsShort.${key}`) : item.reason}
                                                    </span>
                                                    {key && <span className="block truncate text-xs text-muted-foreground">{item.reason}</span>}
                                                </span>
                                                <span className="flex items-center gap-2">
                                                    <span className="h-2 w-24 overflow-hidden rounded-full bg-muted">
                                                        <span className={cn('block h-full rounded-full', item.status === 'FAILED' ? 'bg-destructive' : 'bg-warning')} style={{ width: `${(item.count / reasonMax) * 100}%` }} />
                                                    </span>
                                                    <span className="w-12 text-right text-sm font-semibold tabular-nums">{formatNumber(item.count)}</span>
                                                </span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </Card>
                </>
            )}

            <div id="parent-journal-log" className="scroll-mt-20">
                <ParentMessageLog key={`${period}:${focusKey}`} initial={{ ...focus, from, to }} />
            </div>

            <details className="group rounded-2xl border bg-card">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold">
                    {t('parentAdmin.journal.broadcasts')}
                    <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="p-2 pt-0 sm:p-3 sm:pt-0">
                    <BroadcastHistory />
                </div>
            </details>
        </div>
    );
}
