import { useState } from 'react';
import { Gift } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { FilterSearchForm } from '@/components/common/FilterSearchForm';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedPost } from '@/lib/auth-session';
import { formatDate, formatNumber } from '@/lib/date';
import type { School } from '@/types/school';
import { PARENT_FILTERS } from './constants';

const GRANT_DAYS = [7, 30, 90, 365] as const;

interface ParentRow {
    id: number;
    phone: string;
    language: string;
    connectedAt: string;
    used: number;
    activeUntil: string | null;
    lastPlan: string | null;
    lastPaidAt: string | null;
    totalPaid: number;
    children: { name: string; school: string; className: string | null }[];
}

interface ParentsPage {
    page: number;
    totalPages: number;
    total: number;
    freeLimit: number;
    items: ParentRow[];
}

/** Ota-onalar ro‘yxati: kim to‘lagan, kim bepul, kim limitga yetgan. Telefon qisman yashirilgan. */
export function BillingParents({ filter, schoolId, onChange }: { filter: string; schoolId: string; onChange: (next: { filter?: string; schoolId?: string }) => void }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [page, setPage] = useState(1);
    const [q, setQ] = useState('');
    const [error, setError] = useState('');
    const schools = useApiQuery<School[]>('/schools');
    const params = new URLSearchParams({ page: String(page), limit: '20', filter });
    if (schoolId) params.set('schoolId', schoolId);
    if (q) params.set('q', q);
    const { data, loading, error: loadError, retry } = useApiQuery<ParentsPage>(`/parent-notify/billing/parents?${params.toString()}`);

    async function grant(row: ParentRow, days: number) {
        const ok = await confirm({
            title: t('parentAdmin.billingDash.grantTitle'),
            description: t('parentAdmin.billingDash.grantText', { phone: row.phone, days }),
            confirmLabel: t('parentAdmin.billingDash.grant'),
        });
        if (!ok) return;
        setError('');
        try {
            await authorizedPost(`/parent-notify/billing/parents/${row.id}/grant`, { days });
            retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        }
    }

    return (
        <Card className="gap-4 p-4 sm:p-5">
            {dialog}
            <div className="grid gap-4 sm:grid-cols-[1fr_1fr_1.5fr]">
                <Field label={t('parentAdmin.billingDash.filter')}>
                    <SelectField
                        value={filter}
                        onValueChange={(value) => {
                            setPage(1);
                            onChange({ filter: value });
                        }}
                        options={PARENT_FILTERS.map((value) => ({ value, label: t(`parentAdmin.billingDash.filters.${value}`) }))}
                        aria-label={t('parentAdmin.billingDash.filter')}
                    />
                </Field>
                <Field label={t('common.school')}>
                    <SelectField
                        value={schoolId}
                        onValueChange={(value) => {
                            setPage(1);
                            onChange({ schoolId: value });
                        }}
                        emptyOption={t('filters.allSchools')}
                        options={(schools.data ?? []).map((school) => ({ value: String(school.id), label: school.name, keywords: school.name }))}
                        aria-label={t('common.school')}
                    />
                </Field>
                <FilterSearchForm
                    label={t('parentAdmin.billingDash.searchParent')}
                    placeholder={t('parentAdmin.billingDash.searchParentPlaceholder')}
                    initialValue={q}
                    onSearch={(value) => {
                        setPage(1);
                        setQ(value);
                    }}
                />
            </div>

            {(error || loadError) && !data && <ErrorState message={error || loadError} onRetry={retry} />}
            {error && data && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {loading && !data ? (
                <LoadingState rows={5} />
            ) : data && data.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('parentAdmin.billingDash.noParents')}</p>
            ) : data ? (
                <>
                    <div className="overflow-x-auto rounded-xl border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="pl-4">{t('parentAdmin.billingDash.parent')}</TableHead>
                                    <TableHead>{t('parentAdmin.billingDash.children')}</TableHead>
                                    <TableHead>{t('parentAdmin.billingDash.filter')}</TableHead>
                                    <TableHead>{t('parentAdmin.billingDash.lastPayment')}</TableHead>
                                    <TableHead className="text-right">{t('parentAdmin.billingDash.totalPaid')}</TableHead>
                                    <TableHead className="pr-4" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.items.map((row) => (
                                    <TableRow key={row.id}>
                                        <TableCell className="pl-4 whitespace-nowrap tabular-nums">
                                            <p className="font-semibold">{row.phone}</p>
                                            <p className="text-xs text-muted-foreground">{formatDate(row.connectedAt)}</p>
                                        </TableCell>
                                        <TableCell className="min-w-56 whitespace-normal">
                                            {row.children.length === 0 ? (
                                                <span className="text-muted-foreground">—</span>
                                            ) : (
                                                <ul className="list-none space-y-1.5 text-sm">
                                                    {row.children.map((child) => (
                                                        <li key={child.name} className="leading-tight">
                                                            <span className="block font-medium">{child.name}</span>
                                                            <span className="block text-xs text-muted-foreground">{child.school}{child.className ? ` · ${child.className}` : ''}</span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </TableCell>
                                        <TableCell className="whitespace-normal">
                                            {row.activeUntil ? (
                                                <span className="flex flex-col gap-1">
                                                    <StatusBadge tone="success">{t('parentAdmin.billingDash.paidBadge')}</StatusBadge>
                                                    <span className="text-xs text-muted-foreground">{t('parentAdmin.billingDash.until', { date: formatDate(row.activeUntil) })}</span>
                                                </span>
                                            ) : (
                                                <span className="flex flex-col gap-1">
                                                    <StatusBadge tone={row.used >= data.freeLimit ? 'warning' : 'neutral'}>{row.used >= data.freeLimit ? t('parentAdmin.billingDash.limitBadge') : t('parentAdmin.billingDash.freeBadge')}</StatusBadge>
                                                    <span className="text-xs text-muted-foreground tabular-nums">{row.used} / {data.freeLimit}</span>
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="whitespace-nowrap text-sm">
                                            {row.lastPaidAt ? (
                                                <>
                                                    {formatDate(row.lastPaidAt)}
                                                    <span className="block text-xs text-muted-foreground">{t(`parentAdmin.billing.plans.${row.lastPlan ?? ''}`, { defaultValue: row.lastPlan ?? '' })}</span>
                                                </>
                                            ) : (
                                                '—'
                                            )}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">{row.totalPaid > 0 ? formatNumber(row.totalPaid) : '—'}</TableCell>
                                        <TableCell className="pr-4 text-right">
                                            <DropdownMenu>
                                                <DropdownMenuTrigger asChild>
                                                    <Button type="button" size="sm" variant="outline">
                                                        <Gift aria-hidden="true" />
                                                        {t('parentAdmin.billingDash.grant')}
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    {GRANT_DAYS.map((days) => (
                                                        <DropdownMenuItem key={days} onSelect={() => void grant(row, days)}>
                                                            {t('parentAdmin.billingDash.days', { count: days })}
                                                        </DropdownMenuItem>
                                                    ))}
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                    <Pagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} pageSize={20} shownCount={data.items.length} label={t('parentAdmin.billingDash.parent')} />
                </>
            ) : null}
            <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.billingDash.privacy')}</p>
        </Card>
    );
}
