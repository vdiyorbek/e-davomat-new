import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FilterSearchForm } from '@/components/common/FilterSearchForm';
import { ErrorState, LoadingState } from '@/components/common/states';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatNumber } from '@/lib/date';

interface SchoolRow {
    schoolId: number;
    name: string;
    district: string;
    students: number;
    connected: number;
    connectedPercent: number;
    paid: number;
    conversion: number;
    limitHit: number;
}

function Meter({ percent, tone }: { percent: number; tone: string }) {
    return (
        <span className="flex items-center gap-2">
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, percent)}%` }} />
            </span>
            <span className="tabular-nums">{percent}%</span>
        </span>
    );
}

/** Maktab kesimi: o‘quvchilar, ulangan ota-onalar, to‘laganlar va limitga yetganlar. */
export function BillingSchools({ onOpenParents }: { onOpenParents: (schoolId: number) => void }) {
    const { t } = useTranslation();
    const [q, setQ] = useState('');
    const { data, loading, error, retry } = useApiQuery<SchoolRow[]>(`/parent-notify/billing/schools${q ? `?q=${encodeURIComponent(q)}` : ''}`);

    return (
        <Card className="gap-4 p-4 sm:p-5">
            <FilterSearchForm label={t('parentAdmin.billingDash.searchSchool')} placeholder={t('parentAdmin.billingDash.searchSchoolPlaceholder')} initialValue={q} onSearch={setQ} />
            {loading && !data ? (
                <LoadingState rows={4} />
            ) : error && !data ? (
                <ErrorState message={error} onRetry={retry} />
            ) : data && data.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('parentAdmin.billingDash.noSchools')}</p>
            ) : data ? (
                <div className="overflow-x-auto rounded-xl border">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="pl-4">{t('parentAdmin.schools.school')}</TableHead>
                                <TableHead className="text-right">{t('parentAdmin.schools.students')}</TableHead>
                                <TableHead>{t('parentAdmin.billingDash.connectedShare')}</TableHead>
                                <TableHead className="text-right">{t('parentAdmin.billingDash.paidParents')}</TableHead>
                                <TableHead>{t('parentAdmin.billingDash.conversion')}</TableHead>
                                <TableHead className="pr-4 text-right">{t('parentAdmin.billingDash.limitHit')}</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {data.map((row) => (
                                <TableRow key={row.schoolId} className="cursor-pointer hover:bg-muted/40" onClick={() => onOpenParents(row.schoolId)}>
                                    <TableCell className="pl-4 whitespace-normal">
                                        <p className="font-semibold">{row.name}</p>
                                        <p className="text-xs text-muted-foreground">{row.district}</p>
                                    </TableCell>
                                    <TableCell className="text-right tabular-nums">{formatNumber(row.students)}</TableCell>
                                    <TableCell>
                                        <span className="flex flex-col gap-1">
                                            <span className="tabular-nums text-sm">{formatNumber(row.connected)}</span>
                                            <Meter percent={row.connectedPercent} tone="bg-primary" />
                                        </span>
                                    </TableCell>
                                    <TableCell className="text-right font-semibold tabular-nums">{formatNumber(row.paid)}</TableCell>
                                    <TableCell>
                                        <Meter percent={row.conversion} tone="bg-success" />
                                    </TableCell>
                                    <TableCell className="pr-4 text-right tabular-nums">{formatNumber(row.limitHit)}</TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            ) : null}
            <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.billingDash.schoolsHint')}</p>
        </Card>
    );
}
