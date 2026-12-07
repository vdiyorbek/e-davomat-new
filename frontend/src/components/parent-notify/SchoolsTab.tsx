import { useMemo, useState } from 'react';
import { Plus, School as SchoolIcon, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TimePicker } from '@/components/common/TimePicker';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedPost, authorizedPut } from '@/lib/auth-session';
import { formatNumber } from '@/lib/date';
import type { School } from '@/types/school';

interface PilotSchool {
    schoolId: number;
    name: string;
    district: string;
    enabled: boolean;
    absentTime: string;
    graceMinutes: number;
    showEventPhotos: boolean;
    students: number;
    linked: number;
    /** Amaldagi obunasi bor (to‘lov qilgan) ulangan ota-onalar. */
    paid: number;
    /** Kirish terminallari ishonchli emas bo‘lsa «kelmadi» xabarlari to‘xtatiladi. */
    entry?: { ok: boolean; reason: string; terminals: number; unreliable: number };
}

function SchoolRow({ school, onSaved }: { school: PilotSchool; onSaved: () => void }) {
    const { t } = useTranslation();
    const [time, setTime] = useState(school.absentTime);
    const [grace, setGrace] = useState(String(school.graceMinutes));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { confirm, dialog } = useConfirm();

    async function save(patch: { enabled?: boolean; showEventPhotos?: boolean }) {
        setBusy(true);
        setError('');
        try {
            await authorizedPut(`/parent-notify/schools/${school.schoolId}`, {
                enabled: patch.enabled ?? school.enabled,
                absentTime: time,
                graceMinutes: Number(grace) || 0,
                showEventPhotos: patch.showEventPhotos ?? school.showEventPhotos,
            });
            onSaved();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    const dirty = time !== school.absentTime || Number(grace) !== school.graceMinutes;
    return (
        <TableRow>
            <TableCell className="pl-4 whitespace-normal">
                <span className="font-medium [overflow-wrap:anywhere]">{school.name}</span>
                <span className="block text-xs text-muted-foreground">{school.district}</span>
                {school.enabled && school.entry && !school.entry.ok && (
                    <StatusBadge tone="warning" className="mt-1">
                        {t(`parentAdmin.schools.entry.${school.entry.reason}`, { defaultValue: school.entry.reason })}
                    </StatusBadge>
                )}
                {error && <span className="block text-xs text-destructive">{error}</span>}
            </TableCell>
            <TableCell className="tabular-nums">{formatNumber(school.students)}</TableCell>
            <TableCell className="tabular-nums">{formatNumber(school.linked)}</TableCell>
            <TableCell className="tabular-nums">{formatNumber(school.paid)}</TableCell>
            <TableCell>
                <TimePicker value={time} onChange={(event) => setTime(event.target.value)} disabled={busy} aria-label={t('parentAdmin.schools.absentTime')} />
            </TableCell>
            <TableCell>
                <Input
                    inputMode="numeric"
                    className="w-20"
                    value={grace}
                    onChange={(event) => setGrace(event.target.value.replace(/\D/g, '').slice(0, 3))}
                    disabled={busy}
                    aria-label={t('parentAdmin.schools.grace')}
                />
            </TableCell>
            <TableCell>
                <Switch checked={school.enabled} disabled={busy} onCheckedChange={(checked) => void save({ enabled: checked })} aria-label={t('parentAdmin.schools.enabled')} />
            </TableCell>
            <TableCell>
                <Switch
                    checked={school.showEventPhotos}
                    disabled={busy}
                    aria-label={t('parentAdmin.schools.eventPhotos')}
                    onCheckedChange={(checked) => {
                        if (!checked) return void save({ showEventPhotos: false });
                        void confirm({
                            title: t('parentAdmin.schools.photosConfirmTitle'),
                            description: t('parentAdmin.schools.photosConfirmText', { name: school.name }),
                            confirmLabel: t('parentAdmin.schools.eventPhotos'),
                        }).then((ok) => {
                            if (ok) void save({ showEventPhotos: true });
                        });
                    }}
                />
                {dialog}
            </TableCell>
            <TableCell className="pr-4">
                <Button type="button" size="sm" variant="outline" disabled={busy || !dirty} onClick={() => void save({})}>
                    {t('parentAdmin.save')}
                </Button>
            </TableCell>
        </TableRow>
    );
}

type Filter = 'all' | 'enabled' | 'disabled';

/** Ota-onalarga xabar yuboriladigan maktablar: qidiruv, holat bo‘yicha filtr va sahifalash. */
export function SchoolsTab() {
    const { t } = useTranslation();
    const { confirm, dialog: confirmDialog } = useConfirm();
    const schools = useApiQuery<PilotSchool[]>('/parent-notify/schools');
    const allSchools = useApiQuery<School[]>('/schools');
    const [picked, setPicked] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [q, setQ] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);

    async function addSchool() {
        if (!picked) return;
        setBusy(true);
        setError('');
        try {
            await authorizedPut(`/parent-notify/schools/${picked}`, { enabled: true, absentTime: '09:30', graceMinutes: 60 });
            setPicked('');
            schools.retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function enableAll() {
        const ok = await confirm({
            title: t('parentAdmin.schools.enableAllTitle'),
            description: t('parentAdmin.schools.enableAllText'),
            confirmLabel: t('parentAdmin.schools.enableAll'),
        });
        if (!ok) return;
        setBusy(true);
        setError('');
        try {
            await authorizedPost('/parent-notify/schools/enable-all', {});
            schools.retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    const all = useMemo(() => schools.data ?? [], [schools.data]);
    const existing = new Set(all.map((item) => item.schoolId));
    const options = (allSchools.data ?? [])
        .filter((school) => !existing.has(school.id))
        .map((school) => ({ value: String(school.id), label: `${school.name} · ${school.district.name}`, keywords: `${school.name} ${school.district.name}` }));

    const filtered = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return all.filter((item) => {
            if (filter === 'enabled' && !item.enabled) return false;
            if (filter === 'disabled' && item.enabled) return false;
            return !needle || `${item.name} ${item.district}`.toLowerCase().includes(needle);
        });
    }, [all, q, filter]);
    const totalPages = Math.max(Math.ceil(filtered.length / pageSize), 1);
    const current = Math.min(page, totalPages);
    const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
    const enabledCount = all.filter((item) => item.enabled).length;
    const linkedTotal = all.reduce((sum, item) => sum + item.linked, 0);
    const paidTotal = all.reduce((sum, item) => sum + item.paid, 0);

    return (
        <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
                {[
                    [t('parentAdmin.schools.statEnabled'), `${formatNumber(enabledCount)} / ${formatNumber(all.length)}`],
                    [t('parentAdmin.schools.linked'), formatNumber(linkedTotal)],
                    [t('parentAdmin.schools.paid'), formatNumber(paidTotal)],
                ].map(([label, value]) => (
                    <Card key={label} className="gap-1 p-4">
                        <p className="text-xs text-muted-foreground">{label}</p>
                        <p className="font-heading text-2xl font-bold tabular-nums">{value}</p>
                    </Card>
                ))}
            </div>

            <Card className="gap-4 p-4 sm:p-5">
                <div>
                    <h2 className="font-heading text-base font-bold">{t('parentAdmin.schools.title')}</h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.schools.description')}</p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 basis-64">
                        <SelectField value={picked} onValueChange={setPicked} options={options} placeholder={t('parentAdmin.schools.pick')} aria-label={t('parentAdmin.schools.pick')} />
                    </div>
                    <Button type="button" disabled={busy || !picked} onClick={() => void addSchool()}>
                        <Plus aria-hidden="true" />
                        {t('parentAdmin.schools.add')}
                    </Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void enableAll()}>
                        <SchoolIcon aria-hidden="true" />
                        {t('parentAdmin.schools.enableAll')}
                    </Button>
                    {confirmDialog}
                </div>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

                <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                    <div className="relative min-w-56 flex-1">
                        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            className="pl-9"
                            value={q}
                            onChange={(event) => {
                                setQ(event.target.value);
                                setPage(1);
                            }}
                            placeholder={t('parentAdmin.schools.searchPlaceholder')}
                            aria-label={t('parentAdmin.schools.searchPlaceholder')}
                        />
                    </div>
                    <div className="flex gap-1" role="group" aria-label={t('parentAdmin.schools.enabled')}>
                        {(['all', 'enabled', 'disabled'] as const).map((value) => (
                            <Button
                                key={value}
                                type="button"
                                size="sm"
                                variant={filter === value ? 'default' : 'outline'}
                                aria-pressed={filter === value}
                                onClick={() => {
                                    setFilter(value);
                                    setPage(1);
                                }}
                            >
                                {t(`parentAdmin.schools.filter.${value}`)}
                            </Button>
                        ))}
                    </div>
                </div>

                {schools.loading && !schools.data ? (
                    <LoadingState rows={2} />
                ) : filtered.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('parentAdmin.schools.empty')}</p>
                ) : (
                    <>
                        <div className="overflow-x-auto rounded-xl border">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-4">{t('parentAdmin.schools.school')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.students')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.linked')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.paid')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.absentTime')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.grace')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.enabled')}</TableHead>
                                        <TableHead>{t('parentAdmin.schools.eventPhotos')}</TableHead>
                                        <TableHead className="pr-4" />
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {visible.map((school) => (
                                        <SchoolRow key={`${school.schoolId}:${school.enabled}:${school.absentTime}:${school.graceMinutes}:${school.showEventPhotos}`} school={school} onSaved={() => schools.retry()} />
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                        <Pagination
                            page={current}
                            totalPages={totalPages}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setPageSize(size);
                                setPage(1);
                            }}
                            total={filtered.length}
                            pageSize={pageSize}
                            shownCount={visible.length}
                            label={t('parentAdmin.schools.school')}
                        />
                    </>
                )}
            </Card>
        </div>
    );
}
