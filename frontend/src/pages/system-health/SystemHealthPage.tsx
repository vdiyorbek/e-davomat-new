import { useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, ClipboardCopy, Cpu, Database, Fingerprint, HardDrive, Image, Layers, Radio, RefreshCw, ScanFace, ChartNoAxesColumn, Send, Server } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DETAIL_KEYS } from '@/components/system-health/detail-keys';
import type { DetailKey } from '@/components/system-health/detail-keys';
import { HealthDetailsDialog } from '@/components/system-health/HealthDetailsDialog';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';
import { formatDateTime, formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';
import { Switch } from '@/components/ui/switch';
import type { CheckKey, CheckStatus, HealthCheck, HealthIncident, HealthSnapshot } from '@/types/system-health';

const ICONS: Record<CheckKey, LucideIcon> = {
    database: Database,
    redis: Layers,
    queues: Layers,
    disk: HardDrive,
    push: Radio,
    stats: ChartNoAxesColumn,
    photos: Image,
    terminals: ScanFace,
    telegram: Send,
    process: Cpu,
    server: Server,
    face: Fingerprint,
};

/** Tekshiruvlar mantiqiy guruhlarga bo‘lingan. */
const GROUPS: { id: 'core' | 'flow' | 'extra'; keys: CheckKey[] }[] = [
    { id: 'core', keys: ['database', 'redis', 'queues', 'server', 'process', 'disk'] },
    { id: 'flow', keys: ['terminals', 'push', 'photos', 'stats'] },
    { id: 'extra', keys: ['telegram', 'face'] },
];

const BAR: Record<CheckStatus, string> = { ok: 'bg-success', warn: 'bg-warning', crit: 'bg-destructive' };

/** Oxirgi ≈ 1 soatlik holat chizig‘i. */
function Trend({ line, label }: { line: CheckStatus[]; label: string }) {
    if (line.length < 2) return null;
    return (
        <div role="img" aria-label={label} title={label} className="flex h-3 items-end gap-px">
            {line.map((status, index) => (
                <span key={index} className={cn('w-1 flex-1 rounded-[1px]', BAR[status], status === 'ok' ? 'h-1.5 opacity-60' : status === 'warn' ? 'h-2.5' : 'h-3')} />
            ))}
        </div>
    );
}

const TONE: Record<CheckStatus, StatusTone> = { ok: 'success', warn: 'warning', crit: 'danger' };
const STATUS_ICON: Record<CheckStatus, LucideIcon> = { ok: CircleCheck, warn: CircleAlert, crit: CircleX };

/** Tarjima shabloniga beriladigan qiymatlar (raqamlar formatlanadi). */
function useValues(check: HealthCheck) {
    const { t } = useTranslation();
    const values: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(check.metrics)) {
        values[key] = typeof value === 'number' ? formatNumber(value) : (value ?? '—');
    }
    const uptime = check.metrics.uptimeMinutes;
    if (typeof uptime === 'number') {
        values.uptime = t('systemHealth.duration', { h: Math.floor(uptime / 60), m: uptime % 60 });
    }
    return values;
}

function CheckCard({ check, onDetails }: { check: HealthCheck; onDetails: (key: DetailKey) => void }) {
    const { t } = useTranslation();
    const values = useValues(check);
    const Icon = ICONS[check.key];
    const idle = (check.key === 'push' || check.key === 'stats') && check.metrics.working === 0;
    const error = typeof check.metrics.error === 'string' ? check.metrics.error : null;
    const noData = check.metrics.minutes === null && !idle && !error;

    return (
        <Card
            size="sm"
            className={cn(
                'gap-3 px-4',
                check.status === 'crit' && 'border-destructive/40',
                check.status === 'warn' && 'border-warning/50',
            )}
        >
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
                        <Icon aria-hidden="true" className="size-4.5" />
                    </span>
                    <h3 className="font-heading text-sm font-bold [overflow-wrap:anywhere]">{t(`systemHealth.checks.${check.key}.name`)}</h3>
                </div>
                <StatusBadge tone={TONE[check.status]} className="shrink-0">
                    {t(`systemHealth.status.${check.status}`)}
                </StatusBadge>
            </div>
            <p className="text-sm [overflow-wrap:anywhere]">
                {error
                    ? t('systemHealth.error', { error })
                    : idle
                      ? t('systemHealth.idle')
                      : noData
                        ? t('systemHealth.noData')
                        : typeof check.metrics.state === 'string'
                          ? t(`systemHealth.checks.${check.key}.states.${check.metrics.state}`, values)
                          : t(`systemHealth.checks.${check.key}.text`, values)}
            </p>
            <Trend line={check.trend ?? []} label={t('systemHealth.trend')} />
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground tabular-nums">{t('systemHealth.since', { time: formatDateTime(check.since) })}</p>
                {(DETAIL_KEYS as readonly string[]).includes(check.key) && (
                    <Button type="button" size="sm" variant="outline" onClick={() => onDetails(check.key as DetailKey)}>
                        {t('systemHealth.details.button')}
                    </Button>
                )}
            </div>
        </Card>
    );
}

function Incidents() {
    const { t } = useTranslation();
    const query = useApiQuery<HealthIncident[]>('/system/health/incidents');
    const [shown, setShown] = useState(8);
    const rows = query.data ?? [];
    return (
        <Card className="gap-3 p-4 sm:p-5">
            <div>
                <h2 className="font-heading text-base font-bold">{t('systemHealth.incidents')}</h2>
                <p className="mt-1 text-xs text-muted-foreground">{t('systemHealth.incidentsHint')}</p>
            </div>
            {query.loading && !query.data ? (
                <LoadingState rows={2} />
            ) : rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('systemHealth.noIncidents')}</p>
            ) : (
                <>
                    <ul className="divide-y rounded-xl border">
                        {rows.slice(0, shown).map((row, index) => (
                            <li key={`${row.key}:${row.at}:${index}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                                <span>
                                    {t('systemHealth.changed', {
                                        name: t(`systemHealth.checks.${row.key}.name`),
                                        from: t(`systemHealth.status.${row.from}`),
                                        to: t(`systemHealth.status.${row.to}`),
                                    })}
                                </span>
                                <span className="flex items-center gap-2">
                                    <StatusBadge tone={TONE[row.to]}>{t(`systemHealth.status.${row.to}`)}</StatusBadge>
                                    <span className="text-xs text-muted-foreground tabular-nums">{formatDateTime(row.at)}</span>
                                </span>
                            </li>
                        ))}
                    </ul>
                    {shown < rows.length && (
                        <div className="flex justify-center">
                            <Button type="button" size="sm" variant="outline" onClick={() => setShown((value) => value + 10)}>
                                {t('systemHealth.showMore')}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </Card>
    );
}

/** Bosh administrator uchun tizim holati: baza, Redis, navbatlar, server, disk va ma’lumot oqimi. */
export function SystemHealthPage() {
    const { t } = useTranslation();
    const { data, loading, error, retry } = useApiQuery<HealthSnapshot>('/system/health');
    const [opened, setOpened] = useState<DetailKey | null>(null);
    const [auto, setAuto] = useState(true);
    const [onlyProblems, setOnlyProblems] = useState(false);
    const [copied, setCopied] = useState(false);

    useInterval(retry, auto ? 30_000 : null);

    const Overall = data ? STATUS_ICON[data.overall] : CircleCheck;
    const counts = { ok: 0, warn: 0, crit: 0 };
    for (const check of data?.checks ?? []) counts[check.status] += 1;

    async function copyReport() {
        if (!data) return;
        const lines = [
            `${t('systemHealth.title')} — ${formatDateTime(data.generatedAt)}`,
            t(`systemHealth.overall.${data.overall}`),
            ...data.checks.map((check) => `${t(`systemHealth.status.${check.status}`)} · ${t(`systemHealth.checks.${check.key}.name`)}`),
        ];
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            /* clipboard mavjud emas */
        }
    }

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('systemHealth.title')}
                description={t('systemHealth.description')}
                actions={
                    <>
                        <Button type="button" variant="outline" disabled={!data} onClick={() => void copyReport()}>
                            <ClipboardCopy aria-hidden="true" />
                            {copied ? t('systemHealth.copied') : t('systemHealth.copy')}
                        </Button>
                        <Button type="button" variant="outline" onClick={retry}>
                            <RefreshCw aria-hidden="true" />
                            {t('systemHealth.refresh')}
                        </Button>
                    </>
                }
            />
            {loading && !data ? (
                <LoadingState rows={4} />
            ) : error && !data ? (
                <ErrorState message={error} onRetry={retry} />
            ) : data ? (
                <>
                    <div
                        role="status"
                        className={cn(
                            'flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3',
                            data.overall === 'ok' && 'border-success/40 bg-success/8',
                            data.overall === 'warn' && 'border-warning/50 bg-warning/10',
                            data.overall === 'crit' && 'border-destructive/40 bg-destructive/8',
                        )}
                    >
                        <Overall
                            aria-hidden="true"
                            className={cn(
                                'size-6',
                                data.overall === 'ok' && 'text-success',
                                data.overall === 'warn' && 'text-warning',
                                data.overall === 'crit' && 'text-destructive',
                            )}
                        />
                        <div>
                            <p className="font-heading text-base font-bold">{t(`systemHealth.overall.${data.overall}`)}</p>
                            <p className="text-xs text-muted-foreground tabular-nums">{t('systemHealth.summary', counts)}</p>
                        </div>
                        <p className="ml-auto text-xs text-muted-foreground tabular-nums">
                            {t('systemHealth.updated', { time: formatDateTime(data.generatedAt) })}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex gap-1" role="group" aria-label={t('systemHealth.title')}>
                            <Button type="button" size="sm" variant={onlyProblems ? 'outline' : 'default'} aria-pressed={!onlyProblems} onClick={() => setOnlyProblems(false)}>
                                {t('systemHealth.all')}
                            </Button>
                            <Button type="button" size="sm" variant={onlyProblems ? 'default' : 'outline'} aria-pressed={onlyProblems} onClick={() => setOnlyProblems(true)}>
                                {t('systemHealth.problems')}
                                {counts.warn + counts.crit > 0 && <span className="ml-1 tabular-nums">({counts.warn + counts.crit})</span>}
                            </Button>
                        </div>
                        <label className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Switch checked={auto} onCheckedChange={setAuto} aria-label={t('systemHealth.auto')} />
                            {t('systemHealth.auto')}
                        </label>
                    </div>

                    {onlyProblems && counts.warn + counts.crit === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t('systemHealth.noProblems')}</p>}

                    {GROUPS.map((group) => {
                        const checks = group.keys
                            .map((key) => data.checks.find((check) => check.key === key))
                            .filter((check): check is HealthCheck => Boolean(check))
                            .filter((check) => !onlyProblems || check.status !== 'ok');
                        if (checks.length === 0) return null;
                        return (
                            <section key={group.id} aria-label={t(`systemHealth.groups.${group.id}`)} className="space-y-3">
                                <h2 className="text-xs font-bold tracking-[0.14em] text-muted-foreground uppercase">{t(`systemHealth.groups.${group.id}`)}</h2>
                                <ul className="grid list-none gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                    {checks.map((check) => (
                                        <li key={check.key}>
                                            <CheckCard check={check} onDetails={setOpened} />
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        );
                    })}

                    <Incidents />
                </>
            ) : null}
            <HealthDetailsDialog checkKey={opened} onClose={() => setOpened(null)} />
        </div>
    );
}
