import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useDuration } from '@/hooks/useDuration';
import { personFullName } from '@/lib/person';
import { cn } from '@/lib/utils';
import type { AttendancePeriodRow } from '@/types/daily-attendance';

import { PersonAttendanceDialog } from './PersonAttendanceDialog';

interface Props {
    items: AttendancePeriodRow[];
    startIndex: number;
    to: string;
    mode: 'students' | 'teachers';
}

/** Raqam nolga teng bo‘lsa xira «—», aks holda berilgan rangda. */
function Count({ value, tone }: { value: number; tone?: 'success' | 'danger' | 'primary' | 'warning' }) {
    if (value === 0) return <span className="text-muted-foreground">0</span>;
    return (
        <span
            className={cn(
                'font-semibold tabular-nums',
                tone === 'success' && 'text-success',
                tone === 'danger' && 'text-destructive',
                tone === 'primary' && 'text-primary',
                tone === 'warning' && 'text-foreground',
            )}
        >
            {value}
        </span>
    );
}

/** Davr bo‘yicha jamlama: har bir shaxsga nechta kun kelgan / kelmagan / kechikkan. */
export function AttendancePeriodTable({ items, startIndex, to, mode }: Props) {
    const { t } = useTranslation();
    const duration = useDuration();
    const students = mode === 'students';
    const [selected, setSelected] = useState<AttendancePeriodRow | null>(null);

    const nameOf = (row: AttendancePeriodRow) => personFullName(row.person, t('attendance.noPerson'));

    function renderName(row: AttendancePeriodRow) {
        return row.person ? (
            <Button
                variant="link"
                size="auto"
                type="button"
                onClick={() => setSelected(row)}
                className="text-left font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:underline"
            >
                {nameOf(row)}
            </Button>
        ) : (
            <span className="text-muted-foreground">{nameOf(row)}</span>
        );
    }

    const lateText = (row: AttendancePeriodRow) => (row.lateDays > 0 ? duration(row.lateMinutes) : '—');

    return (
        <>
            {/* Telefon va planshet: kartalar */}
            <ul className="grid list-none gap-3 sm:grid-cols-2 xl:hidden">
                {items.map((row) => (
                    <li key={`${row.pnfl}:${row.schoolId}`}>
                        <Card size="sm" className="gap-3 px-4">
                            <div className="min-w-0">
                                <p className="leading-6 [overflow-wrap:anywhere]">{renderName(row)}</p>
                                <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                                    {row.school.name}
                                    {students && row.className && ` · ${row.className}`}
                                </p>
                            </div>
                            <dl className="grid grid-cols-4 gap-2 text-center text-xs">
                                <div>
                                    <dt className="text-muted-foreground">{t('attendance.period.present')}</dt>
                                    <dd className="mt-0.5 text-base"><Count value={row.presentDays} tone="success" /></dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">{t('attendance.period.absent')}</dt>
                                    <dd className="mt-0.5 text-base"><Count value={row.absentDays} tone="danger" /></dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">{t('attendance.period.excused')}</dt>
                                    <dd className="mt-0.5 text-base"><Count value={row.excusedDays} tone="primary" /></dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">{t('attendance.period.lateDays')}</dt>
                                    <dd className="mt-0.5 text-base"><Count value={row.lateDays} tone="warning" /></dd>
                                </div>
                            </dl>
                            {row.lateDays > 0 && (
                                <p className="text-xs text-muted-foreground">
                                    {t('attendance.period.lateTotal')}: <span className="font-semibold text-foreground tabular-nums">{lateText(row)}</span>
                                </p>
                            )}
                        </Card>
                    </li>
                ))}
            </ul>

            {/* Kompyuter: jadval */}
            <Card className="hidden py-0 xl:flex">
                <Table className="min-w-[900px]">
                    <TableHeader className="bg-muted/50">
                        <TableRow className="hover:bg-transparent">
                            <TableHead className="w-14 pl-5">{t('common.number')}</TableHead>
                            <TableHead>{t('common.fullName')}</TableHead>
                            <TableHead>{t('common.school')}</TableHead>
                            {students && <TableHead className="w-20">{t('common.class')}</TableHead>}
                            <TableHead className="text-center">{t('attendance.period.workDays')}</TableHead>
                            <TableHead className="text-center">{t('attendance.period.present')}</TableHead>
                            <TableHead className="text-center">{t('attendance.period.absent')}</TableHead>
                            <TableHead className="text-center">{t('attendance.period.excused')}</TableHead>
                            <TableHead className="text-center">{t('attendance.period.lateDays')}</TableHead>
                            <TableHead className="pr-5">{t('attendance.period.lateTotal')}</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {items.map((row, index) => (
                            <TableRow key={`${row.pnfl}:${row.schoolId}`}>
                                <TableCell className="pl-5 text-muted-foreground tabular-nums">{startIndex + index}</TableCell>
                                <TableCell className="max-w-72 whitespace-normal">
                                    {renderName(row)}
                                    <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">{row.pnfl}</span>
                                </TableCell>
                                <TableCell className="max-w-64 whitespace-normal">
                                    <span className="font-medium">{row.school.name}</span>
                                    <span className="mt-0.5 block text-xs text-muted-foreground">{row.school.districtName}</span>
                                </TableCell>
                                {students && (
                                    <TableCell>
                                        {row.className ? (
                                            <span className="inline-flex rounded-md bg-muted px-2 py-0.5 text-xs font-semibold">{row.className}</span>
                                        ) : (
                                            '—'
                                        )}
                                    </TableCell>
                                )}
                                <TableCell className="text-center tabular-nums">{row.workDays}</TableCell>
                                <TableCell className="text-center"><Count value={row.presentDays} tone="success" /></TableCell>
                                <TableCell className="text-center"><Count value={row.absentDays} tone="danger" /></TableCell>
                                <TableCell className="text-center"><Count value={row.excusedDays} tone="primary" /></TableCell>
                                <TableCell className="text-center"><Count value={row.lateDays} tone="warning" /></TableCell>
                                <TableCell className="pr-5 tabular-nums">{lateText(row)}</TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </Card>

            {selected && (
                <PersonAttendanceDialog
                    key={`${selected.pnfl}:${selected.schoolId}`}
                    open
                    onOpenChange={(open) => !open && setSelected(null)}
                    pnfl={selected.pnfl}
                    name={nameOf(selected)}
                    schoolName={selected.school.name}
                    mode={mode}
                    endDate={to}
                />
            )}
        </>
    );
}
