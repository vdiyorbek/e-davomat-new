import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, Clock3, Search, Wallet, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DatePicker } from '@/components/common/DatePicker';
import { Field } from '@/components/common/Field';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatDate, formatDateTime, formatNumber } from '@/lib/date';
import { cn } from '@/lib/utils';

interface PaymentRow {
    id: number;
    linkId: number;
    plan: string;
    amount: number;
    status: 'PAID' | 'PENDING' | 'FAILED';
    provider: 'CLICK' | 'TELEGRAM' | 'MANUAL';
    clickTransId: string | null;
    chargeId: string | null;
    periodStart: string | null;
    periodEnd: string | null;
    createdAt: string;
    paidAt: string | null;
    phone: string | null;
    telegramId: string | null;
    parentBlocked: boolean;
    children: { name: string; place: string | null }[];
    childCount: number;
}

interface PaymentsResponse {
    data: PaymentRow[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    summary: Record<string, { count: number; amount: number }>;
}

const TONE: Record<string, StatusTone> = { PAID: 'success', PENDING: 'info', FAILED: 'danger' };
const PROVIDERS = ['CLICK', 'TELEGRAM', 'MANUAL'] as const;
const PLANS = ['MONTH', 'YEAR', 'GRANT'] as const;

function Detail({ row, onClose, onParent }: { row: PaymentRow | null; onClose: () => void; onParent: (linkId: number) => void }) {
    const { t } = useTranslation();
    if (!row) return null;
    const currency = t('parentAdmin.billing.currency');
    const steps = [
        { label: t('parentAdmin.payments.started'), value: formatDateTime(row.createdAt), ok: true },
        ...(row.paidAt ? [{ label: t('parentAdmin.payments.paidAt'), value: formatDateTime(row.paidAt), ok: true }] : []),
    ];
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="flex flex-wrap items-center gap-2">
                        {t('parentAdmin.payments.paymentNo', { id: row.id })}
                        <StatusBadge tone={TONE[row.status] ?? 'neutral'}>{t(`parentAdmin.payments.status.${row.status}`)}</StatusBadge>
                    </DialogTitle>
                    <DialogDescription className="tabular-nums">
                        {formatNumber(row.amount)} {currency} · {t(`parentAdmin.billing.plans.${row.plan}`, { defaultValue: row.plan })} · {t(`parentAdmin.payments.provider.${row.provider}`)}
                    </DialogDescription>
                </DialogHeader>

                <ol className="space-y-2 border-l pl-4">
                    {steps.map((step) => (
                        <li key={step.label} className="relative text-sm">
                            <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-success" aria-hidden="true" />
                            <span className="font-medium">{step.label}</span>
                            <span className="ml-2 tabular-nums">{step.value}</span>
                        </li>
                    ))}
                    {row.status !== 'PAID' && (
                        <li className="relative text-sm">
                            <span className={cn('absolute -left-[21px] top-1.5 size-2.5 rounded-full', row.status === 'FAILED' ? 'bg-destructive' : 'bg-info')} aria-hidden="true" />
                            <span className="font-medium">{t(`parentAdmin.payments.status.${row.status}`)}</span>
                            <span className="block text-xs text-muted-foreground">{t(`parentAdmin.payments.hint.${row.status}`)}</span>
                        </li>
                    )}
                </ol>

                <dl className="grid gap-3 rounded-xl border p-3 text-sm sm:grid-cols-2">
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.payments.parent')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{row.phone ?? '—'}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.payments.telegramId')}</dt>
                        <dd className="mt-0.5 select-all tabular-nums">{row.telegramId ?? '—'}</dd>
                    </div>
                    <div>
                        <dt className="text-xs text-muted-foreground">{t('parentAdmin.payments.period')}</dt>
                        <dd className="mt-0.5 tabular-nums">{row.periodStart && row.periodEnd ? `${formatDate(row.periodStart)} — ${formatDate(row.periodEnd)}` : '—'}</dd>
                    </div>
                    {row.provider === 'CLICK' && (
                        <div>
                            <dt className="text-xs text-muted-foreground">{t('parentAdmin.payments.clickTransId')}</dt>
                            <dd className="mt-0.5 select-all tabular-nums">{row.clickTransId ?? '—'}</dd>
                        </div>
                    )}
                    {row.chargeId && (
                        <div className="sm:col-span-2">
                            <dt className="text-xs text-muted-foreground">{t('parentAdmin.payments.chargeId')}</dt>
                            <dd className="mt-0.5 select-all font-mono text-xs [overflow-wrap:anywhere]">{row.chargeId}</dd>
                        </div>
                    )}
                </dl>

                {row.children.length > 0 && (
                    <section className="space-y-1.5">
                        <p className="text-xs font-semibold text-muted-foreground">{t('parentAdmin.payments.children')}</p>
                        <ul className="space-y-1 text-sm">
                            {row.children.map((child) => (
                                <li key={child.name}>
                                    {child.name}
                                    {child.place && <span className="block text-xs text-muted-foreground">{child.place}</span>}
                                </li>
                            ))}
                            {row.childCount > row.children.length && <li className="text-xs text-muted-foreground">{t('parentAdmin.payments.more', { count: row.childCount - row.children.length })}</li>}
                        </ul>
                    </section>
                )}

                <Button type="button" variant="outline" onClick={() => onParent(row.linkId)}>
                    {t('parentAdmin.payments.allOfParent')}
                </Button>
            </DialogContent>
        </Dialog>
    );
}

/** To‘lovlar tarixi: kim, qachon, qancha va qaysi usul bilan to‘lagan; filtr va tafsilotlar. */
export function BillingPayments() {
    const { t } = useTranslation();
    const [status, setStatus] = useState('');
    const [provider, setProvider] = useState('');
    const [plan, setPlan] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [search, setSearch] = useState('');
    const [q, setQ] = useState('');
    const [linkId, setLinkId] = useState('');
    const [page, setPage] = useState(1);
    const [opened, setOpened] = useState<PaymentRow | null>(null);

    const url = useMemo(() => {
        const params = new URLSearchParams({ page: String(page), limit: '25' });
        if (status) params.set('status', status);
        if (provider) params.set('provider', provider);
        if (plan) params.set('plan', plan);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        if (q) params.set('q', q);
        if (linkId) params.set('linkId', linkId);
        return `/parent-notify/billing/payments?${params.toString()}`;
    }, [page, status, provider, plan, from, to, q, linkId]);
    const query = useApiQuery<PaymentsResponse>(url);
    const data = query.data;
    const currency = t('parentAdmin.billing.currency');

    const reset = (apply: () => void) => {
        apply();
        setPage(1);
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        reset(() => setQ(search.trim()));
    };
    const paid = data?.summary.PAID;
    const average = paid && paid.count > 0 ? Math.round(paid.amount / paid.count) : 0;

    return (
        <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {(
                    [
                        { key: 'PAID', icon: CheckCircle2, tone: 'bg-success/15 text-success', value: `${formatNumber(paid?.amount ?? 0)} ${currency}`, hint: t('parentAdmin.payments.tiles.paidHint', { count: paid?.count ?? 0, avg: formatNumber(average) }) },
                        { key: 'PENDING', icon: Clock3, tone: 'bg-info/15 text-info', value: formatNumber(data?.summary.PENDING?.count ?? 0), hint: t('parentAdmin.payments.tiles.pendingHint') },
                        { key: 'FAILED', icon: XCircle, tone: 'bg-destructive/15 text-destructive', value: formatNumber(data?.summary.FAILED?.count ?? 0), hint: t('parentAdmin.payments.tiles.failedHint') },
                    ] as const
                ).map((tile) => (
                    <button
                        key={tile.key}
                        type="button"
                        aria-pressed={status === tile.key}
                        onClick={() => reset(() => setStatus(status === tile.key ? '' : tile.key))}
                        className={cn('flex items-center gap-3 rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring', status === tile.key && 'border-primary ring-1 ring-primary/40')}
                    >
                        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', tile.tone)} aria-hidden="true">
                            <tile.icon className="size-4" />
                        </span>
                        <span className="min-w-0">
                            <span className="block text-xs text-muted-foreground">{t(`parentAdmin.payments.tiles.${tile.key}`)}</span>
                            <span className="block font-heading text-xl font-bold tabular-nums leading-tight">{tile.value}</span>
                            <span className="block text-xs text-muted-foreground">{tile.hint}</span>
                        </span>
                    </button>
                ))}
                <div className="flex items-center gap-3 rounded-2xl border bg-card p-4">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary" aria-hidden="true">
                        <Wallet className="size-4" />
                    </span>
                    <span className="min-w-0">
                        <span className="block text-xs text-muted-foreground">{t('parentAdmin.payments.tiles.total')}</span>
                        <span className="block font-heading text-xl font-bold tabular-nums leading-tight">{formatNumber(data?.total ?? 0)}</span>
                        <span className="block text-xs text-muted-foreground">{t('parentAdmin.payments.tiles.totalHint')}</span>
                    </span>
                </div>
            </div>

            <Card className="gap-4 p-4 sm:p-5">
                <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_9rem_9rem_1.4fr_auto] xl:items-end">
                    <Field label={t('parentAdmin.payments.providerLabel')} htmlFor="pay-provider">
                        <SelectField id="pay-provider" value={provider} onValueChange={(value) => reset(() => setProvider(value))} emptyOption={t('parentAdmin.payments.all')} options={PROVIDERS.map((key) => ({ value: key, label: t(`parentAdmin.payments.provider.${key}`) }))} />
                    </Field>
                    <Field label={t('parentAdmin.billing.plan')} htmlFor="pay-plan">
                        <SelectField id="pay-plan" value={plan} onValueChange={(value) => reset(() => setPlan(value))} emptyOption={t('parentAdmin.payments.all')} options={PLANS.map((key) => ({ value: key, label: t(`parentAdmin.billing.plans.${key}`, { defaultValue: key }) }))} />
                    </Field>
                    <Field label={t('parentAdmin.messages.from')} htmlFor="pay-from">
                        <DatePicker id="pay-from" clearable max={to || undefined} value={from} onChange={(event) => reset(() => setFrom(event.target.value))} />
                    </Field>
                    <Field label={t('parentAdmin.messages.to')} htmlFor="pay-to">
                        <DatePicker id="pay-to" clearable min={from || undefined} value={to} onChange={(event) => reset(() => setTo(event.target.value))} />
                    </Field>
                    <Field label={t('parentAdmin.messages.search')} htmlFor="pay-q">
                        <Input id="pay-q" value={search} maxLength={60} onChange={(event) => setSearch(event.target.value)} placeholder={t('parentAdmin.payments.searchPlaceholder')} />
                    </Field>
                    <Button type="submit">
                        <Search aria-hidden="true" />
                        {t('common.search')}
                    </Button>
                </form>

                {linkId && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                        <span className="font-semibold">{t('parentAdmin.payments.parentFilter')}</span>
                        <Button type="button" size="sm" variant="ghost" className="ml-auto h-6 px-2" onClick={() => reset(() => setLinkId(''))}>
                            {t('parentAdmin.journal.clear')}
                        </Button>
                    </div>
                )}

                {query.loading && !data && <LoadingState rows={4} />}
                {query.error && !data && <ErrorState message={query.error} onRetry={query.retry} />}
                {data && data.data.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t('parentAdmin.billing.noPayments')}</p>}
                {data && data.data.length > 0 && (
                    <>
                        <div className="overflow-x-auto rounded-xl border">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-4">{t('parentAdmin.messages.time')}</TableHead>
                                        <TableHead>{t('parentAdmin.payments.parent')}</TableHead>
                                        <TableHead>{t('parentAdmin.payments.children')}</TableHead>
                                        <TableHead>{t('parentAdmin.billing.amount')}</TableHead>
                                        <TableHead>{t('parentAdmin.payments.providerLabel')}</TableHead>
                                        <TableHead>{t('parentAdmin.messages.status')}</TableHead>
                                        <TableHead className="pr-4">{t('parentAdmin.payments.period')}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.data.map((row) => (
                                        <TableRow key={row.id} className="cursor-pointer" onClick={() => setOpened(row)}>
                                            <TableCell className="pl-4 tabular-nums">
                                                <span className="font-medium">{formatDateTime(row.paidAt ?? row.createdAt)}</span>
                                                <span className="block text-xs text-muted-foreground">#{row.id}</span>
                                            </TableCell>
                                            <TableCell className="whitespace-nowrap tabular-nums">
                                                {row.phone ?? '—'}
                                                <span className="block text-xs text-muted-foreground">{row.telegramId ? `ID ${row.telegramId}` : '—'}</span>
                                            </TableCell>
                                            <TableCell className="whitespace-normal">
                                                {row.children[0]?.name ?? '—'}
                                                {row.childCount > 1 && <span className="text-xs text-muted-foreground"> +{row.childCount - 1}</span>}
                                                {row.children[0]?.place && <span className="block max-w-56 truncate text-xs text-muted-foreground">{row.children[0].place}</span>}
                                            </TableCell>
                                            <TableCell className="whitespace-nowrap tabular-nums">
                                                <span className="font-semibold">{formatNumber(row.amount)}</span>
                                                <span className="block text-xs text-muted-foreground">{t(`parentAdmin.billing.plans.${row.plan}`, { defaultValue: row.plan })}</span>
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge tone={row.provider === 'CLICK' ? 'info' : row.provider === 'MANUAL' ? 'neutral' : 'warning'}>{t(`parentAdmin.payments.provider.${row.provider}`)}</StatusBadge>
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge tone={TONE[row.status] ?? 'neutral'}>{t(`parentAdmin.payments.status.${row.status}`)}</StatusBadge>
                                            </TableCell>
                                            <TableCell className="pr-4 whitespace-nowrap text-xs tabular-nums text-muted-foreground">{row.periodEnd ? `${row.periodStart ? formatDate(row.periodStart) : '…'} — ${formatDate(row.periodEnd)}` : '—'}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                        <Pagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} pageSize={data.limit} shownCount={data.data.length} />
                    </>
                )}
            </Card>
            <Detail
                row={opened}
                onClose={() => setOpened(null)}
                onParent={(id) => {
                    setOpened(null);
                    reset(() => setLinkId(String(id)));
                }}
            />
        </div>
    );
}
