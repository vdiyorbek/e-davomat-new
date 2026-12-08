import { useRef, useState } from 'react';
import { Link2Off, Plus, Search, UserMinus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Pagination } from '@/components/common/Pagination';
import { FaceAttempts } from '@/components/parent-notify/FaceAttempts';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedGet, authorizedPost } from '@/lib/auth-session';
import { formatDate, formatDateTime, formatNumber } from '@/lib/date';

interface ParentRow {
    id: number;
    phone: string | null;
    telegramId: string;
    blocked: boolean;
    childCount: number;
    children: { personId: number; name: string; relations: string[]; place: string | null; hidden: boolean }[];
    faceCount: number;
    pickCount: number;
}

interface Paged<T> {
    data: T[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}

interface Child {
    personId: number;
    name: string;
    birthDate: string | null;
    relation: string;
    place: string | null;
    hidden: boolean;
    source: string;
    attachedAt: string | null;
}

interface HistoryRow {
    id: number;
    action: string;
    source: string;
    student: string | null;
    note: string | null;
    by: string | null;
    createdAt: string;
}

interface Detail {
    id: number;
    phone: string | null;
    telegramId: string;
    language: string;
    blocked: boolean;
    children: Child[];
    history: HistoryRow[];
}

interface LinkRequest {
    id: number;
    student: string;
    place: string | null;
    relation: string;
    phone: string | null;
    currentPhone: string | null;
    createdAt: string;
}

interface Student {
    personId: number;
    name: string;
    birthDate: string | null;
    place: string | null;
}

const SOURCE_TONE: Record<string, StatusTone> = {
    SCHOOL: 'neutral',
    FACE: 'info',
    FACE_PICK: 'warning',
    ADMIN: 'primary',
    PARENT: 'neutral',
};

/** Matn maydoni bilan tasdiqlash oynasi: izoh va (ixtiyoriy) ota-onaga xabar. */
function ActionDialog({
    open,
    title,
    description,
    confirmLabel,
    destructive,
    children,
    busy,
    error,
    onClose,
    onConfirm,
    note,
    setNote,
    notify,
    setNotify,
    disabled,
}: {
    open: boolean;
    title: string;
    description?: string;
    confirmLabel: string;
    destructive?: boolean;
    children?: React.ReactNode;
    busy: boolean;
    error: string;
    onClose: () => void;
    onConfirm: () => void;
    note: string;
    setNote: (value: string) => void;
    notify?: boolean;
    setNotify?: (value: boolean) => void;
    disabled?: boolean;
}) {
    const { t } = useTranslation();
    return (
        <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    {description && <DialogDescription>{description}</DialogDescription>}
                </DialogHeader>
                <div className="space-y-4">
                    {children}
                    <div className="space-y-1.5">
                        <Label htmlFor="parent-admin-note">{t('parentAdmin.parents.note')}</Label>
                        <Textarea
                            id="parent-admin-note"
                            rows={2}
                            maxLength={300}
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            placeholder={t('parentAdmin.parents.notePlaceholder')}
                        />
                    </div>
                    {setNotify && (
                        <div className="flex items-center gap-2">
                            <Checkbox id="parent-admin-notify" checked={notify} onCheckedChange={(value) => setNotify(value === true)} />
                            <Label htmlFor="parent-admin-notify" className="text-sm font-normal">
                                {t('parentAdmin.parents.notify')}
                            </Label>
                        </div>
                    )}
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                        {t('common.cancel')}
                    </Button>
                    <Button type="button" variant={destructive ? 'destructive' : 'default'} disabled={busy || disabled} onClick={onConfirm}>
                        {confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

type Action = { kind: 'detach'; child: Child } | { kind: 'attach' } | { kind: 'unlink' } | null;

function ParentCard({ linkId, onChanged }: { linkId: number; onChanged: () => void }) {
    const { t } = useTranslation();
    const query = useApiQuery<Detail>(`/parent-notify/parents/${linkId}`);
    const [action, setAction] = useState<Action>(null);
    const [note, setNote] = useState('');
    const [notify, setNotify] = useState(false);
    const [mode, setMode] = useState<'HIDE' | 'REMOVE'>('HIDE');
    const [forced, setForced] = useState(false);
    const [relation, setRelation] = useState<'FATHER' | 'MOTHER'>('FATHER');
    const [studentQuery, setStudentQuery] = useState('');
    const [students, setStudents] = useState<Student[] | null>(null);
    const [selected, setSelected] = useState<Student | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [conflict, setConflict] = useState<{
        currentPhone: string | null;
    } | null>(null);

    function close() {
        setConflict(null);
        setAction(null);
        setNote('');
        setNotify(false);
        setMode('HIDE');
        setForced(false);
        setSelected(null);
        setStudents(null);
        setStudentQuery('');
        setError('');
    }

    async function run(path: string, body: Record<string, unknown>) {
        setBusy(true);
        setError('');
        try {
            await authorizedPost(path, body);
            close();
            query.retry();
            onChanged();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function attachNow(replace: boolean) {
        if (!selected) return;
        setBusy(true);
        setError('');
        try {
            const result = await authorizedPost<{
                outcome: string;
                currentPhone?: string | null;
            }>(`/parent-notify/parents/${linkId}/children`, {
                personId: selected.personId,
                relation,
                note,
                replace,
            });
            if (result.outcome === 'CONFLICT') {
                setConflict({ currentPhone: result.currentPhone ?? null });
                return;
            }
            close();
            query.retry();
            onChanged();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function searchStudents() {
        setError('');
        try {
            setStudents(await authorizedGet<Student[]>(`/parent-notify/parents/students?q=${encodeURIComponent(studentQuery.trim())}`));
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        }
    }

    const data = query.data;
    if (query.loading && !data) return <LoadingState rows={2} />;
    if (query.error && !data) return <ErrorState message={query.error} onRetry={query.retry} />;
    if (!data) return null;
    const detachChild = action?.kind === 'detach' ? action.child : null;
    const needsForce = detachChild?.source === 'SCHOOL' && mode === 'REMOVE';

    return (
        <Card className="gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="font-heading text-base font-bold tabular-nums">{data.phone ?? '—'}</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                        Telegram ID {data.telegramId} · {data.language}
                        {data.blocked && (
                            <StatusBadge tone="danger" className="ml-2">
                                {t('parentAdmin.parents.blocked')}
                            </StatusBadge>
                        )}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setAction({ kind: 'attach' })}>
                        <Plus aria-hidden="true" />
                        {t('parentAdmin.parents.attach')}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="text-destructive" onClick={() => setAction({ kind: 'unlink' })}>
                        <Link2Off aria-hidden="true" />
                        {t('parentAdmin.parents.unlink')}
                    </Button>
                </div>
            </div>

            {data.children.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('parentAdmin.parents.noChildren')}</p>
            ) : (
                <ul className="divide-y rounded-xl border">
                    {data.children.map((child) => (
                        <li key={child.personId} className="flex flex-wrap items-center justify-between gap-3 p-3">
                            <div className="min-w-0">
                                <p className="font-medium [overflow-wrap:anywhere]">{child.name}</p>
                                <p className="text-xs text-muted-foreground">
                                    {[
                                        child.place,
                                        child.birthDate ? formatDate(child.birthDate) : null,
                                        t(`parentAdmin.parents.relation.${child.relation}`, {
                                            defaultValue: child.relation,
                                        }),
                                    ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                </p>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    <StatusBadge tone={SOURCE_TONE[child.source] ?? 'neutral'}>
                                        {t(`parentAdmin.parents.source.${child.source}`, {
                                            defaultValue: child.source,
                                        })}
                                    </StatusBadge>
                                    {child.hidden && <StatusBadge tone="warning">{t('parentAdmin.parents.hidden')}</StatusBadge>}
                                    {child.attachedAt && <span className="text-xs text-muted-foreground">{formatDateTime(child.attachedAt)}</span>}
                                </div>
                            </div>
                            {child.hidden ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void run(`/parent-notify/parents/${linkId}/children/${child.personId}/unhide`, {})}
                                >
                                    {t('parentAdmin.parents.unhide')}
                                </Button>
                            ) : (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="text-destructive"
                                    onClick={() => setAction({ kind: 'detach', child })}
                                >
                                    <UserMinus aria-hidden="true" />
                                    {t('parentAdmin.parents.detach')}
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            <div>
                <h4 className="mb-2 text-sm font-semibold">{t('parentAdmin.parents.history')}</h4>
                {data.history.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t('parentAdmin.parents.noHistory')}</p>
                ) : (
                    <ul className="space-y-1.5 text-xs">
                        {data.history.map((row) => (
                            <li key={row.id} className="rounded-lg bg-muted/50 px-3 py-2">
                                <span className="tabular-nums text-muted-foreground">{formatDateTime(row.createdAt)}</span>{' '}
                                <span className="font-medium">
                                    {t(`parentAdmin.parents.action.${row.action}`, {
                                        defaultValue: row.action,
                                    })}
                                </span>
                                {row.student && <> · {row.student}</>}
                                <span className="text-muted-foreground">
                                    {' '}
                                    ·{' '}
                                    {t(`parentAdmin.parents.source.${row.source}`, {
                                        defaultValue: row.source,
                                    })}
                                </span>
                                {row.by && <span className="text-muted-foreground"> · {row.by}</span>}
                                {row.note && <span className="block text-muted-foreground">“{row.note}”</span>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <ActionDialog
                open={detachChild !== null}
                title={t('parentAdmin.parents.detachTitle', {
                    name: detachChild?.name ?? '',
                })}
                description={t('parentAdmin.parents.detachText')}
                confirmLabel={mode === 'REMOVE' ? t('parentAdmin.parents.removeConfirm') : t('parentAdmin.parents.hideConfirm')}
                destructive={mode === 'REMOVE'}
                busy={busy}
                error={error}
                onClose={close}
                note={note}
                setNote={setNote}
                notify={notify}
                setNotify={setNotify}
                disabled={needsForce && !forced}
                onConfirm={() =>
                    detachChild && void run(`/parent-notify/parents/${linkId}/children/${detachChild.personId}/detach`, { mode, force: forced, note, notify })
                }
            >
                <RadioGroup value={mode} onValueChange={(value) => setMode(value as 'HIDE' | 'REMOVE')}>
                    <Label className="flex items-start gap-2 font-normal">
                        <RadioGroupItem value="HIDE" className="mt-0.5" />
                        <span>
                            <span className="font-medium">{t('parentAdmin.parents.modeHide')}</span>
                            <span className="block text-xs text-muted-foreground">{t('parentAdmin.parents.modeHideHint')}</span>
                        </span>
                    </Label>
                    <Label className="flex items-start gap-2 font-normal">
                        <RadioGroupItem value="REMOVE" className="mt-0.5" />
                        <span>
                            <span className="font-medium">{t('parentAdmin.parents.modeRemove')}</span>
                            <span className="block text-xs text-muted-foreground">{t('parentAdmin.parents.modeRemoveHint')}</span>
                        </span>
                    </Label>
                </RadioGroup>
                {needsForce && (
                    <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                        <Checkbox id="parent-admin-force" checked={forced} onCheckedChange={(value) => setForced(value === true)} className="mt-0.5" />
                        <Label htmlFor="parent-admin-force" className="text-xs leading-5 font-normal">
                            {t('parentAdmin.parents.forceText')}
                        </Label>
                    </div>
                )}
            </ActionDialog>

            <ActionDialog
                open={action?.kind === 'attach'}
                title={t('parentAdmin.parents.attachTitle')}
                description={t('parentAdmin.parents.attachText')}
                busy={busy}
                error={error}
                onClose={close}
                note={note}
                setNote={setNote}
                disabled={!selected}
                confirmLabel={conflict ? t('parentAdmin.links.replace') : t('parentAdmin.parents.attach')}
                destructive={Boolean(conflict)}
                onConfirm={() => selected && void attachNow(Boolean(conflict))}
            >
                {conflict && (
                    <div role="alert" className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
                        <p className="font-semibold">{t('parentAdmin.links.conflictTitle')}</p>
                        <p className="mt-1 text-xs leading-5">
                            {t('parentAdmin.links.conflictText', {
                                relation: t(`parentAdmin.parents.relation.${relation}`),
                                current: conflict.currentPhone ?? t('parentAdmin.links.noCurrent'),
                            })}
                        </p>
                    </div>
                )}
                <div className="space-y-2">
                    <div className="flex gap-2">
                        <Input
                            value={studentQuery}
                            placeholder={t('parentAdmin.parents.studentSearch')}
                            onChange={(event) => setStudentQuery(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') void searchStudents();
                            }}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            disabled={studentQuery.trim().length < 3}
                            onClick={() => void searchStudents()}
                            aria-label={t('parentAdmin.parents.search')}
                        >
                            <Search aria-hidden="true" />
                        </Button>
                    </div>
                    {students && students.length === 0 && <p className="text-xs text-muted-foreground">{t('parentAdmin.parents.noStudents')}</p>}
                    {students && students.length > 0 && (
                        <ul className="max-h-48 divide-y overflow-auto rounded-xl border">
                            {students.map((student) => (
                                <li key={student.personId}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelected(student);
                                            setConflict(null);
                                        }}
                                        className={`w-full px-3 py-2 text-left text-sm hover:bg-muted ${selected?.personId === student.personId ? 'bg-primary/10' : ''}`}
                                    >
                                        <span className="font-medium">{student.name}</span>
                                        <span className="block text-xs text-muted-foreground">
                                            {[student.place, student.birthDate ? formatDate(student.birthDate) : null].filter(Boolean).join(' · ')}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <RadioGroup value={relation} onValueChange={(value) => setRelation(value as 'FATHER' | 'MOTHER')} className="grid-cols-2">
                    <Label className="flex items-center gap-2 font-normal">
                        <RadioGroupItem value="FATHER" />
                        {t('parentAdmin.parents.relation.FATHER')}
                    </Label>
                    <Label className="flex items-center gap-2 font-normal">
                        <RadioGroupItem value="MOTHER" />
                        {t('parentAdmin.parents.relation.MOTHER')}
                    </Label>
                </RadioGroup>
            </ActionDialog>

            <ActionDialog
                open={action?.kind === 'unlink'}
                title={t('parentAdmin.parents.unlinkTitle')}
                description={t('parentAdmin.parents.unlinkText')}
                confirmLabel={t('parentAdmin.parents.unlink')}
                destructive
                busy={busy}
                error={error}
                onClose={close}
                note={note}
                setNote={setNote}
                notify={notify}
                setNotify={setNotify}
                onConfirm={() => void run(`/parent-notify/parents/${linkId}/unlink`, { note, notify })}
            />
        </Card>
    );
}

/** Ota-ona rasm orqali qo‘shmoqchi, lekin raqam mos kelmagan so‘rovlar: Bosh administrator tasdiqlaydi yoki rad etadi. */
function LinkRequests({ onDecided }: { onDecided: () => void }) {
    const { t } = useTranslation();
    const [page, setPage] = useState(1);
    const query = useApiQuery<Paged<LinkRequest>>(`/parent-notify/link-requests?status=PENDING&page=${page}`);
    const [target, setTarget] = useState<{
        row: LinkRequest;
        kind: 'approve' | 'reject';
    } | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const result = query.data;

    async function decide() {
        if (!target) return;
        setBusy(true);
        setError('');
        try {
            await authorizedPost(`/parent-notify/link-requests/${target.row.id}/${target.kind}`, { note });
            setTarget(null);
            setNote('');
            query.retry();
            onDecided();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    if (!result || (result.total === 0 && !query.loading)) return null;
    return (
        <Card className="gap-3 border-warning/50 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="font-heading text-base font-bold">{t('parentAdmin.links.title')}</h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.links.hint')}</p>
                </div>
                <StatusBadge tone="warning">{formatNumber(result.total)}</StatusBadge>
            </div>
            <ul className="divide-y rounded-xl border">
                {result.data.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div className="min-w-0">
                            <p className="font-medium [overflow-wrap:anywhere]">{row.student}</p>
                            <p className="text-xs text-muted-foreground">
                                {[row.place, t(`parentAdmin.parents.relation.${row.relation}`), formatDateTime(row.createdAt)].filter(Boolean).join(' · ')}
                            </p>
                            <p className="mt-1 text-xs tabular-nums">
                                <span className="text-muted-foreground">{t('parentAdmin.links.current')}: </span>
                                {row.currentPhone ?? t('parentAdmin.links.noCurrent')}
                                <span className="text-muted-foreground"> → {t('parentAdmin.links.incoming')}: </span>
                                <span className="font-semibold">{row.phone ?? '—'}</span>
                            </p>
                        </div>
                        <div className="flex gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={() => setTarget({ row, kind: 'reject' })}>
                                {t('parentAdmin.links.reject')}
                            </Button>
                            <Button type="button" size="sm" onClick={() => setTarget({ row, kind: 'approve' })}>
                                {t('parentAdmin.links.approve')}
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>
            {result.totalPages > 1 && (
                <Pagination
                    page={result.page}
                    totalPages={result.totalPages}
                    onPageChange={setPage}
                    total={result.total}
                    pageSize={result.limit}
                    shownCount={result.data.length}
                    label={t('parentAdmin.links.page')}
                />
            )}
            <ActionDialog
                open={target !== null}
                title={target?.kind === 'approve' ? t('parentAdmin.links.approveTitle') : t('parentAdmin.links.rejectTitle')}
                description={target?.kind === 'approve' ? t('parentAdmin.links.approveText') : t('parentAdmin.links.rejectText')}
                confirmLabel={target?.kind === 'approve' ? t('parentAdmin.links.approve') : t('parentAdmin.links.reject')}
                destructive={target?.kind === 'reject'}
                busy={busy}
                error={error}
                onClose={() => {
                    setTarget(null);
                    setNote('');
                    setError('');
                }}
                note={note}
                setNote={setNote}
                onConfirm={() => void decide()}
            />
        </Card>
    );
}

/** Ro‘yxatdagi bitta ota-ona: telefon, holat belgilari va farzandlar (dastlab 2 tasi, qolganlari «Yana N ta» bilan). */
function ParentListItem({ row, active, sameCount, onOpen }: { row: ParentRow; active: boolean; sameCount: number; onOpen: () => void }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const shown = row.children.slice(0, 2);
    const rest = row.children.length - 2;
    return (
        <li className="px-3 py-3">
            <button type="button" onClick={onOpen} className={`block w-full space-y-1.5 rounded-lg text-left hover:bg-muted/60 ${active ? 'bg-primary/10' : ''}`}>
                <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold tabular-nums">{row.phone ?? '—'}</span>
                    <span className="flex flex-wrap gap-1.5">
                        {row.blocked && <StatusBadge tone="danger">{t('parentAdmin.parents.blockedLong')}</StatusBadge>}
                        {row.faceCount > 0 && (
                            <StatusBadge tone={row.pickCount > 0 ? 'warning' : 'info'}>{t('parentAdmin.parents.faceBadgeLong', { count: row.faceCount })}</StatusBadge>
                        )}
                    </span>
                </span>
                {sameCount > 1 && <span className="block text-xs text-warning">{t('parentAdmin.parents.samePhone', { count: sameCount })}</span>}
                <span className="block text-xs text-muted-foreground">{t('parentAdmin.parents.childrenCount', { count: row.childCount })}</span>
                {row.children.length === 0 ? (
                    <span className="block text-sm text-muted-foreground">{t('parentAdmin.parents.noChildren')}</span>
                ) : (
                    <ul className="list-none space-y-1">
                        {shown.map((child) => (
                            <ChildLine key={child.personId} child={child} />
                        ))}
                    </ul>
                )}
            </button>
            {expanded && row.children.length > 2 && (
                <ul className="mt-1 list-none space-y-1 border-l-2 pl-3">
                    {row.children.slice(2).map((child) => (
                        <ChildLine key={child.personId} child={child} />
                    ))}
                </ul>
            )}
            {rest > 0 && (
                <Button type="button" variant="ghost" size="sm" className="mt-1 -ml-2" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
                    {expanded ? t('parentAdmin.parents.showLess') : t('parentAdmin.parents.showMore', { count: rest })}
                </Button>
            )}
        </li>
    );
}

function ChildLine({ child }: { child: ParentRow['children'][number] }) {
    const { t } = useTranslation();
    const relation = child.relations.map((code) => t(`parentAdmin.parents.relation.${code}`, { defaultValue: code })).join(' · ');
    return (
        <li className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-medium">{child.name}</span>
            <span className="text-xs text-muted-foreground">{[relation, child.place].filter(Boolean).join(' · ')}</span>
            {child.hidden && <StatusBadge tone="warning">{t('parentAdmin.parents.hidden')}</StatusBadge>}
        </li>
    );
}

/**
 * Ota-onalar bo‘limi: tasdiqlash kutayotgan so‘rovlar, qidiruv/ro‘yxat, tanlangan ota-ona kartasi va
 * pastda rasm orqali ulash urinishlari. `onChanged` — so‘rov tasdiqlangan/rad etilganda (sahifa tepasidagi sonlar yangilansin).
 */
export function ParentChildrenAdmin({ initialLinkId, onChanged }: { initialLinkId?: number | null; onChanged?: () => void }) {
    const { t } = useTranslation();
    const [q, setQ] = useState('');
    const [applied, setApplied] = useState('');
    const [source, setSource] = useState<'' | 'FACE'>('');
    const [openId, setOpenId] = useState<number | null>(initialLinkId ?? null);
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(10);
    const query = useApiQuery<Paged<ParentRow>>(
        `/parent-notify/parents/search?q=${encodeURIComponent(applied)}${source ? `&source=${source}` : ''}&page=${page}&limit=${limit}`,
    );

    const detailRef = useRef<HTMLDivElement>(null);

    /** Urinishlar jadvalidan ota-onani ochish: kartani almashtiradi va ko‘rinishga olib keladi. */
    function openFromAttempt(linkId: number) {
        setOpenId(linkId);
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        detailRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }

    const result = query.data;
    const rows = result?.data;
    return (
        <div className="space-y-4">
            <LinkRequests
                onDecided={() => {
                    query.retry();
                    onChanged?.();
                }}
            />
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <Card className="gap-3 p-4 sm:p-5">
                    <div>
                        <h2 className="font-heading text-base font-bold">{t('parentAdmin.parents.title')}</h2>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.parents.hint')}</p>
                    </div>
                    <form
                        className="flex flex-wrap gap-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            setApplied(q.trim());
                            setPage(1);
                        }}
                    >
                        <Input
                            className="min-w-56 flex-1"
                            value={q}
                            onChange={(event) => setQ(event.target.value)}
                            placeholder={t('parentAdmin.parents.searchPlaceholder')}
                        />
                        <Button type="submit">
                            <Search aria-hidden="true" />
                            {t('parentAdmin.parents.search')}
                        </Button>
                        <Button
                            type="button"
                            variant={source === 'FACE' ? 'default' : 'outline'}
                            aria-pressed={source === 'FACE'}
                            onClick={() => {
                                setSource(source === 'FACE' ? '' : 'FACE');
                                setPage(1);
                            }}
                        >
                            {t('parentAdmin.parents.onlyFace')}
                        </Button>
                    </form>
                    {query.loading && !rows && <LoadingState rows={2} />}
                    {query.error && !rows && <ErrorState message={query.error} onRetry={query.retry} />}
                    {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">{t('parentAdmin.parents.empty')}</p>}
                    {rows && rows.length > 0 && result && (
                        <p className="text-xs text-muted-foreground">{t('parentAdmin.parents.foundParents', { count: result.total })}</p>
                    )}
                    {rows && rows.length > 0 && (
                        <ul className="divide-y rounded-xl border">
                            {rows.map((row) => (
                                <ParentListItem
                                    key={row.id}
                                    row={row}
                                    active={openId === row.id}
                                    sameCount={rows.filter((other) => other.phone === row.phone).length}
                                    onOpen={() => setOpenId(row.id)}
                                />
                            ))}
                        </ul>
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
                            label={t('parentAdmin.parents.title')}
                        />
                    )}
                </Card>
                <div ref={detailRef} className="min-w-0 scroll-mt-20">
                    {openId !== null ? (
                        <ParentCard key={openId} linkId={openId} onChanged={query.retry} />
                    ) : (
                        <Card className="items-center justify-center p-8 text-center text-sm text-muted-foreground">{t('parentAdmin.parents.pickHint')}</Card>
                    )}
                </div>
            </div>
            <FaceAttempts onOpenParent={openFromAttempt} />
        </div>
    );
}
