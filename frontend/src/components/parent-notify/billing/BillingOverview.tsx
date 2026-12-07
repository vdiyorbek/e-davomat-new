import { AlertTriangle, BadgeCheck, Clock, Gift, Link2, Percent, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { KpiCard } from '@/components/common/KpiCard';
import { ErrorState, LoadingState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatDate, formatNumber } from '@/lib/date';
import { RevenueBars } from './RevenueBars';

export interface Overview {
    enabled: boolean;
    freeLimit: number;
    parents: { connected: number; blocked: number; paying: number; granted: number; expiring: number; limitHit: number; conversion: number };
    revenue: { today: number; month: number; prevMonth: number; total: number; paymentsMonth: number; monthPlans: number; yearPlans: number; average: number; failedWeek: number };
    providers: { provider: string; count: number; amount: number }[];
    funnel: { started: number; paid: number; failed: number; abandoned: number; open: number };
    messages: { sentMonth: number; blockedByLimitMonth: number };
    days: { day: string; amount: number; count: number }[];
    months: { month: string; amount: number; count: number }[];
}

/** To‘lov paneli: asosiy ko‘rsatkichlar, tushum grafiklari va shu oy xabarlari. */
export function BillingOverview({ onOpenParents, onOpenPayments }: { onOpenParents: (filter: string) => void; onOpenPayments: () => void }) {
    const { t } = useTranslation();
    const { data, loading, error, retry } = useApiQuery<Overview>('/parent-notify/billing/overview');
    if (loading && !data) return <LoadingState rows={4} />;
    if (error && !data) return <ErrorState message={error} onRetry={retry} />;
    if (!data) return null;

    const currency = t('parentAdmin.billing.currency');
    const sum = (value: number) => `${formatNumber(value)} ${currency}`;
    const { parents, revenue, messages } = data;
    const change = revenue.prevMonth > 0 ? Math.round(((revenue.month - revenue.prevMonth) / revenue.prevMonth) * 100) : null;
    const totalMessages = messages.sentMonth + messages.blockedByLimitMonth;

    return (
        <div className="space-y-6">
            {!data.enabled && (
                <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                    {t('parentAdmin.billingDash.disabled')}{' '}
                    <Link to="/system-settings?tab=billing" className="font-semibold underline underline-offset-2">
                        {t('parentAdmin.billingDash.settingsLink')}
                    </Link>
                </p>
            )}
            {revenue.failedWeek > 0 && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/8 p-3 text-sm text-destructive">
                    <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                    {t('parentAdmin.billingDash.failedAlert', { count: revenue.failedWeek })}
                </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard
                    label={t('parentAdmin.billingDash.revenueMonth')}
                    value={revenue.month}
                    icon={Wallet}
                    tone="success"
                    hint={`${currency} · ${change === null ? t('parentAdmin.billingDash.noPrev') : t('parentAdmin.billingDash.vsPrev', { percent: `${change > 0 ? '+' : ''}${change}` })}`}
                />
                <KpiCard label={`${t('parentAdmin.billingDash.revenueToday')}, ${currency}`} value={revenue.today} icon={Wallet} tone="primary" hint={t('parentAdmin.billingDash.average', { value: sum(revenue.average) })} />
                <KpiCard label={t('parentAdmin.billingDash.paying')} value={parents.paying} icon={BadgeCheck} tone="success" onClick={() => onOpenParents('PAID')} hint={t('parentAdmin.billingDash.granted', { count: parents.granted })} />
                <KpiCard label={t('parentAdmin.billingDash.conversion')} value={`${parents.conversion}%`} icon={Percent} tone="primary" hint={t('parentAdmin.billingDash.conversionHint')} />
                <KpiCard label={t('parentAdmin.billingDash.connected')} value={parents.connected} icon={Link2} tone="neutral" onClick={() => onOpenParents('ALL')} hint={t('parentAdmin.billingDash.blocked', { count: parents.blocked })} />
                <KpiCard label={t('parentAdmin.billingDash.limitHit')} value={parents.limitHit} icon={Users} tone="warning" onClick={() => onOpenParents('LIMIT')} hint={t('parentAdmin.billingDash.limitHitHint')} />
                <KpiCard label={t('parentAdmin.billingDash.expiring')} value={parents.expiring} icon={Clock} tone="warning" onClick={() => onOpenParents('EXPIRING')} hint={t('parentAdmin.billingDash.expiringHint')} />
                <KpiCard label={`${t('parentAdmin.billingDash.total')}, ${currency}`} value={revenue.total} icon={Gift} tone="neutral" hint={t('parentAdmin.billingDash.plans', { month: revenue.monthPlans, year: revenue.yearPlans })} />
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
                <Card className="gap-3 p-4 lg:col-span-2">
                    <h3 className="text-sm font-bold">{t('parentAdmin.billingDash.dailyTitle')}</h3>
                    <RevenueBars
                        ariaLabel={t('parentAdmin.billingDash.dailyTitle')}
                        bars={data.days.map((day) => ({ label: formatDate(day.day), value: day.amount, title: `${formatDate(day.day)}: ${sum(day.amount)} · ${t('parentAdmin.billingDash.payments', { count: day.count })}` }))}
                    />
                </Card>
                <Card className="gap-3 p-4">
                    <h3 className="text-sm font-bold">{t('parentAdmin.billingDash.monthlyTitle')}</h3>
                    <RevenueBars
                        ariaLabel={t('parentAdmin.billingDash.monthlyTitle')}
                        bars={data.months.map((month) => ({ label: month.month, value: month.amount, title: `${month.month}: ${sum(month.amount)} · ${t('parentAdmin.billingDash.payments', { count: month.count })}` }))}
                    />
                </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
                <Card className="gap-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold">{t('parentAdmin.billingDash.providersTitle')}</h3>
                        <Button type="button" size="sm" variant="ghost" onClick={onOpenPayments}>
                            {t('parentAdmin.billingDash.openPayments')}
                        </Button>
                    </div>
                    {data.providers.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t('parentAdmin.billingDash.noPaymentsMonth')}</p>
                    ) : (
                        <ul className="space-y-3">
                            {data.providers.map((item) => {
                                const total = data.providers.reduce((sum, row) => sum + row.amount, 0);
                                return (
                                    <li key={item.provider}>
                                        <div className="flex items-baseline justify-between gap-2 text-sm">
                                            <span className="font-medium">{t(`parentAdmin.payments.provider.${item.provider}`, { defaultValue: item.provider })}</span>
                                            <span className="tabular-nums text-muted-foreground">
                                                {sum(item.amount)} · {t('parentAdmin.billingDash.payments', { count: item.count })}
                                            </span>
                                        </div>
                                        <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-muted">
                                            <div className={item.provider === 'CLICK' ? 'h-full bg-info' : 'h-full bg-warning'} style={{ width: `${total > 0 ? (item.amount / total) * 100 : 0}%` }} />
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </Card>
                <Card className="gap-3 p-4">
                    <h3 className="text-sm font-bold">{t('parentAdmin.billingDash.funnelTitle')}</h3>
                    <p className="text-xs text-muted-foreground">{t('parentAdmin.billingDash.funnelHint')}</p>
                    <ul className="space-y-2 text-sm">
                        {(
                            [
                                ['started', data.funnel.started, 'bg-primary'],
                                ['paid', data.funnel.paid, 'bg-success'],
                                ['abandoned', data.funnel.abandoned, 'bg-warning'],
                                ['failed', data.funnel.failed, 'bg-destructive'],
                            ] as const
                        ).map(([key, value, color]) => (
                            <li key={key} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2">
                                <span className="text-muted-foreground">{t(`parentAdmin.billingDash.funnel.${key}`)}</span>
                                <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                                    <span className={`block h-full ${color}`} style={{ width: `${data.funnel.started > 0 ? (value / data.funnel.started) * 100 : 0}%` }} />
                                </span>
                                <span className="text-right font-semibold tabular-nums">{formatNumber(value)}</span>
                            </li>
                        ))}
                    </ul>
                </Card>
            </div>

            <Card className="gap-3 p-4">
                <h3 className="text-sm font-bold">{t('parentAdmin.billingDash.messagesTitle')}</h3>
                <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={t('parentAdmin.billingDash.messagesTitle')}>
                    <div className="bg-success" style={{ width: `${totalMessages > 0 ? (messages.sentMonth / totalMessages) * 100 : 0}%` }} />
                    <div className="bg-warning" style={{ width: `${totalMessages > 0 ? (messages.blockedByLimitMonth / totalMessages) * 100 : 0}%` }} />
                </div>
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="size-2.5 rounded-full bg-success" />
                        <dt className="text-muted-foreground">{t('parentAdmin.billingDash.sent')}</dt>
                        <dd className="font-semibold tabular-nums">{formatNumber(messages.sentMonth)}</dd>
                    </div>
                    <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="size-2.5 rounded-full bg-warning" />
                        <dt className="text-muted-foreground">{t('parentAdmin.billingDash.blockedByLimit')}</dt>
                        <dd className="font-semibold tabular-nums">{formatNumber(messages.blockedByLimitMonth)}</dd>
                    </div>
                </dl>
                <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.billingDash.messagesHint', { limit: data.freeLimit })}</p>
            </Card>
        </div>
    );
}
