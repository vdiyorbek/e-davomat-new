import { useEffect, useState } from 'react';
import { Eye, RotateCcw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DatePicker } from '@/components/common/DatePicker';
import { Field } from '@/components/common/Field';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatDateTime } from '@/lib/date';

interface AuditRow {
    id: number;
    createdAt: string;
    userId: number | null;
    userLogin: string | null;
    userRole: string | null;
    action: string;
    entityType: string | null;
    entityId: string | null;
    status: 'OK' | 'FAIL';
    httpStatus: number | null;
    ip: string | null;
    details: Record<string, unknown> | null;
}

interface AuditResponse {
    data: AuditRow[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}

const actionKey = (action: string) => action.replace(/\./g, '_');

/** Bosh administrator: kim, qachon, nimani o‘zgartirgan (parol va tokenlar yozilmaydi). */
export function AuditLogPage() {
    const { t } = useTranslation();
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(50);
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [action, setAction] = useState('');
    const [group, setGroup] = useState('');
    const [status, setStatus] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [opened, setOpened] = useState<AuditRow | null>(null);

    useEffect(() => {
        const value = searchInput.trim();
        if (value === search) return;
        const id = window.setTimeout(() => {
            setSearch(value);
            setPage(1);
        }, 400);
        return () => window.clearTimeout(id);
    }, [searchInput, search]);

    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (group) params.set('group', group);
    if (action) params.set('action', action);
    if (status) params.set('status', status);
    if (from) params.set('from', from);
    if (to) params.set('to', to);

    const query = useApiQuery<AuditResponse>(`/audit-logs?${params.toString()}`);
    const actions = useApiQuery<{ action: string; count: number }[]>('/audit-logs/actions');
    const label = (value: string) => t(`audit.actions.${actionKey(value)}`, { defaultValue: value });
    const hasFilters = Boolean(search || group || action || status || from || to);
    // Bo‘limlar ro‘yxati: mavjud harakatlarning birinchi qismidan.
    const groups = [...new Set((actions.data ?? []).map((item) => item.action.split('.')[0]))];
    const visibleActions = (actions.data ?? []).filter((item) => !group || item.action.startsWith(`${group}.`));

    function reset() {
        setSearchInput('');
        setSearch('');
        setAction('');
        setGroup('');
        setStatus('');
        setFrom('');
        setTo('');
        setPage(1);
    }

    const data = query.data;

    return (
        <div className="w-full min-w-0 space-y-6">
            <PageHeader eyebrow={t('nav.groups.system')} title={t('audit.title')} description={t('audit.description')} />

            <section aria-label={t('common.filters')} className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Field label={t('audit.search')} htmlFor="audit-search" className="sm:col-span-2 xl:col-span-4">
                        <div className="relative">
                            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                id="audit-search"
                                type="search"
                                className="pl-10"
                                value={searchInput}
                                placeholder={t('audit.searchPlaceholder')}
                                onChange={(event) => setSearchInput(event.target.value)}
                            />
                        </div>
                    </Field>
                    <Field label={t('audit.group')}>
                        <SelectField
                            value={group}
                            onValueChange={(value) => {
                                setGroup(value);
                                setAction('');
                                setPage(1);
                            }}
                            emptyOption={t('audit.allGroups')}
                            options={groups.map((value) => ({ value, label: t(`audit.groups.${value}`, { defaultValue: value }) }))}
                            aria-label={t('audit.group')}
                        />
                    </Field>
                    <Field label={t('audit.action')}>
                        <SelectField
                            value={action}
                            onValueChange={(value) => {
                                setAction(value);
                                setPage(1);
                            }}
                            emptyOption={t('audit.allActions')}
                            options={visibleActions.map((item) => ({ value: item.action, label: `${label(item.action)} (${item.count})` }))}
                            aria-label={t('audit.action')}
                        />
                    </Field>
                    <Field label={t('common.status')}>
                        <SelectField
                            value={status}
                            onValueChange={(value) => {
                                setStatus(value);
                                setPage(1);
                            }}
                            emptyOption={t('audit.allStatuses')}
                            options={[
                                { value: 'OK', label: t('audit.status.OK') },
                                { value: 'FAIL', label: t('audit.status.FAIL') },
                            ]}
                            aria-label={t('common.status')}
                        />
                    </Field>
                    <Field label={t('audit.from')}>
                        <DatePicker
                            value={from}
                            clearable
                            onChange={(event) => {
                                setFrom(event.target.value);
                                setPage(1);
                            }}
                        />
                    </Field>
                    <Field label={t('audit.to')}>
                        <DatePicker
                            value={to}
                            clearable
                            onChange={(event) => {
                                setTo(event.target.value);
                                setPage(1);
                            }}
                        />
                    </Field>
                </div>
                {hasFilters && (
                    <Button type="button" variant="outline" size="sm" onClick={reset}>
                        <RotateCcw aria-hidden="true" />
                        {t('common.clearFilters')}
                    </Button>
                )}
            </section>

            {query.loading && !data ? (
                <LoadingState rows={6} />
            ) : query.error && !data ? (
                <ErrorState message={query.error} onRetry={query.retry} />
            ) : !data || data.data.length === 0 ? (
                <EmptyState title={t('audit.emptyTitle')} description={t('audit.empty')} />
            ) : (
                <>
                    <Card className="py-0">
                        <Table className="min-w-[860px]">
                            <TableHeader className="bg-muted/50">
                                <TableRow className="hover:bg-transparent">
                                    <TableHead className="pl-5">{t('audit.time')}</TableHead>
                                    <TableHead>{t('audit.user')}</TableHead>
                                    <TableHead>{t('audit.action')}</TableHead>
                                    <TableHead>{t('audit.object')}</TableHead>
                                    <TableHead>IP</TableHead>
                                    <TableHead>{t('common.status')}</TableHead>
                                    <TableHead className="w-12 pr-4">
                                        <span className="sr-only">{t('audit.details')}</span>
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.data.map((row) => (
                                    <TableRow key={row.id}>
                                        <TableCell className="pl-5 text-sm whitespace-nowrap tabular-nums">{formatDateTime(row.createdAt)}</TableCell>
                                        <TableCell>
                                            <p className="text-sm font-medium">{row.userLogin ?? '—'}</p>
                                            {row.userRole && <p className="text-xs text-muted-foreground">{t(`roles.${row.userRole}`, { defaultValue: row.userRole })}</p>}
                                        </TableCell>
                                        <TableCell className="text-sm">{label(row.action)}</TableCell>
                                        <TableCell className="text-sm text-muted-foreground">
                                            {row.entityType ? `${row.entityType}${row.entityId ? ` #${row.entityId}` : ''}` : '—'}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs">{row.ip ?? '—'}</TableCell>
                                        <TableCell>
                                            <StatusBadge tone={row.status === 'OK' ? 'success' : 'danger'}>
                                                {t(`audit.status.${row.status}`)}
                                                {row.httpStatus && row.status === 'FAIL' ? ` ${row.httpStatus}` : ''}
                                            </StatusBadge>
                                        </TableCell>
                                        <TableCell className="pr-4 text-right">
                                            <Button type="button" size="icon-sm" variant="ghost" aria-label={t('audit.details')} onClick={() => setOpened(row)}>
                                                <Eye aria-hidden="true" />
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Card>
                    <Pagination
                        page={data.page}
                        totalPages={Math.max(1, data.totalPages)}
                        onPageChange={setPage}
                        total={data.total}
                        pageSize={data.limit}
                        shownCount={data.data.length}
                        onPageSizeChange={(size) => {
                            setLimit(size);
                            setPage(1);
                        }}
                    />
                </>
            )}

            <Dialog open={opened !== null} onOpenChange={(open) => !open && setOpened(null)}>
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{opened ? label(opened.action) : ''}</DialogTitle>
                        <DialogDescription>
                            {opened ? `${formatDateTime(opened.createdAt)} · ${opened.userLogin ?? '—'}${opened.ip ? ` · ${opened.ip}` : ''}` : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <pre className="max-h-96 overflow-auto rounded-xl border bg-muted/40 p-3 text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {opened?.details ? JSON.stringify(opened.details, null, 2) : '—'}
                    </pre>
                    <p className="text-xs text-muted-foreground">{t('audit.secretsNote')}</p>
                </DialogContent>
            </Dialog>
        </div>
    );
}
