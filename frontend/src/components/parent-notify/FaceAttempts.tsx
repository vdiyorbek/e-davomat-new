import { ScanFace } from 'lucide-react';
import { useState } from 'react';
import { Pagination } from '@/components/common/Pagination';
import { useTranslation } from 'react-i18next';

import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatDate, formatDateTime } from '@/lib/date';

interface Attempt {
    id: number;
    createdAt: string;
    telegramId: string;
    linkId: number | null;
    phone: string | null;
    birthDate: string | null;
    candidates: number;
    best: number | null;
    second: number | null;
    outcome: string;
    student: string | null;
    top: { id: number; name: string; sim: number }[];
}

const TONE: Record<string, StatusTone> = { MATCHED: 'success', PICKED: 'info', NOT_MATCHED: 'warning', ERROR: 'danger' };

/**
 * Rasm orqali ulash urinishlari: kim, qachon, natija va o‘xshashlik foizi (chegarani to‘g‘rilash uchun).
 * «Ota-onani ochish» tugmasi shu sahifadagi ota-ona kartasini ochadi (`onOpenParent`).
 */
export function FaceAttempts({ onOpenParent }: { onOpenParent: (linkId: number) => void }) {
    const { t } = useTranslation();
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(10);
    const query = useApiQuery<{ data: Attempt[]; total: number; page: number; limit: number; totalPages: number }>(`/parent-notify/face-attempts?page=${page}&limit=${limit}`);
    const result = query.data;
    const data = result?.data;
    return (
        <Card className="gap-3 p-4 sm:p-5">
            <div>
                <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                    <ScanFace aria-hidden="true" className="size-4 text-primary" />
                    {t('parentAdmin.face.title')}
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.face.hint')}</p>
            </div>
            {query.loading && !data && <LoadingState rows={2} />}
            {query.error && !data && <ErrorState message={query.error} onRetry={query.retry} />}
            {data && data.length === 0 && <p className="text-sm text-muted-foreground">{t('parentAdmin.face.empty')}</p>}
            {data && data.length > 0 && (
                <div className="overflow-x-auto rounded-xl border">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="pl-4">{t('parentAdmin.messages.time')}</TableHead>
                                <TableHead>{t('parentAdmin.messages.parent')}</TableHead>
                                <TableHead>{t('parentAdmin.face.birth')}</TableHead>
                                <TableHead>{t('parentAdmin.face.score')}</TableHead>
                                <TableHead className="pr-4">{t('parentAdmin.messages.status')}</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {data.map((row) => (
                                <TableRow key={row.id}>
                                    <TableCell className="pl-4 tabular-nums">{formatDateTime(row.createdAt)}</TableCell>
                                    <TableCell className="whitespace-nowrap tabular-nums">
                                        {row.phone ?? '—'}
                                        <span className="block text-xs text-muted-foreground">ID {row.telegramId}</span>
                                    </TableCell>
                                    <TableCell className="tabular-nums">
                                        {row.birthDate ? formatDate(row.birthDate) : '—'}
                                        <span className="block text-xs text-muted-foreground">{t('parentAdmin.face.candidates', { count: row.candidates })}</span>
                                    </TableCell>
                                    <TableCell className="whitespace-normal tabular-nums">
                                        {row.top.length === 0 ? (
                                            '—'
                                        ) : (
                                            <ol className="space-y-0.5 text-xs">
                                                {row.top.slice(0, 3).map((item, index) => (
                                                    <li key={item.id} className={index === 0 ? 'font-semibold' : 'text-muted-foreground'}>
                                                        {item.sim}% · {item.name || `#${item.id}`} <span className="text-muted-foreground">#{item.id}</span>
                                                    </li>
                                                ))}
                                            </ol>
                                        )}
                                    </TableCell>
                                    <TableCell className="pr-4 whitespace-normal">
                                        <StatusBadge tone={TONE[row.outcome] ?? 'neutral'}>{t(`parentAdmin.face.outcome.${row.outcome}`, { defaultValue: row.outcome })}</StatusBadge>
                                        {row.student && <span className="block text-xs text-muted-foreground">{row.student}</span>}
                                        {row.linkId && (row.outcome === 'PICKED' || row.outcome === 'MATCHED') && (
                                            <button
                                                type="button"
                                                className="mt-1 block text-left text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:underline"
                                                onClick={() => onOpenParent(row.linkId as number)}
                                            >
                                                {t('parentAdmin.parents.openParent')}
                                            </button>
                                        )}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}
            {result && result.total > 0 && (
                <Pagination
                    page={result.page}
                    totalPages={result.totalPages}
                    onPageChange={setPage}
                    onPageSizeChange={(size) => {
                        setLimit(size);
                        setPage(1);
                    }}
                    total={result.total}
                    pageSize={result.limit}
                    shownCount={result.data.length}
                    label={t('parentAdmin.face.title')}
                />
            )}
        </Card>
    );
}
