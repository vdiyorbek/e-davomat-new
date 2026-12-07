import { useEffect, useState } from 'react';
import { Ban, CheckCircle2, Download, FileUp, KeyRound, Loader2, MonitorSmartphone, MoreHorizontal, Pencil, Plus, SendHorizontal, UserCog, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SelectField } from '@/components/common/SelectField';
import { EmptyState, ErrorState, LoadingState, SuccessNotice } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { CreateUserForm } from '@/components/users/CreateUserForm';
import { EditUserForm } from '@/components/users/EditUserForm';
import type { EditableUser } from '@/components/users/EditUserForm';
import { UserAccessForm } from '@/components/users/UserAccessForm';
import type { AccessUser } from '@/components/users/UserAccessForm';
import { BulkResultDialog } from '@/components/users/BulkResultDialog';
import type { BulkRow } from '@/components/users/BulkResultDialog';
import { ImportUsersDialog } from '@/components/users/ImportUsersDialog';
import { UserSessionsDialog } from '@/components/users/UserSessionsDialog';
import type { SessionsUser } from '@/components/users/UserSessionsDialog';
import { useConfirm } from '@/components/common/ConfirmDialog';
import { UsersFilters } from '@/components/users/UsersFilters';
import type { UsersFilterValues } from '@/components/users/UsersFilters';
import { ResetPasswordDialog } from '@/components/users/ResetPasswordDialog';
import type { ResetUser } from '@/components/users/ResetPasswordDialog';
import { UserStatusDialog } from '@/components/users/UserStatusAction';
import type { StatusUser } from '@/components/users/UserStatusAction';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useAuth } from '@/hooks/useAuth';
import { authorizedGet, authorizedPost } from '@/lib/auth-session';
import { downloadBlob } from '@/lib/device';
import { formatDateTime } from '@/lib/date';
import type { UserRole } from '@/types/auth';

interface UserItem {
    id: number;
    login: string;
    fullName: string;
    phoneNumber?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    middleName?: string | null;
    role: UserRole;
    isActive: boolean;
    school: { id: number; name: string } | null;
    district: { id: number; name: string } | null;
    region: { id: number; name: string } | null;
    lastLoginAt: string | null;
    /** 'telegram' — oxirgi kirish mini app orqali; null — parol bilan. */
    lastLoginChannel: string | null;
    telegram: { linked: boolean; username: string | null };
    mustChangePassword: boolean;
}

type BulkAction = 'block' | 'activate' | 'reset-password';

interface BulkResponse {
    action: BulkAction;
    total: number;
    succeeded: number;
    results: (BulkRow & { id: number })[];
}

interface UsersStats {
    total: number;
    blocked: number;
    tempPassword: number;
    never: number;
    inactive30: number;
    noTelegram: number;
}

const DAY_MS = 86_400_000;

interface UsersResponse {
    data: UserItem[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}

const EMPTY_FILTERS: UsersFilterValues = { search: '', role: '', isActive: '', regionId: '', districtId: '', schoolId: '', security: '', telegram: '' };

function initials(user: UserItem) {
    const parts = (user.fullName || user.login).split(/\s+/).filter(Boolean);
    return ((parts[1]?.[0] ?? '') + (parts[0]?.[0] ?? '')).toUpperCase() || user.login.slice(0, 2).toUpperCase();
}

export function UsersPage() {
    const { t } = useTranslation();
    const { session } = useAuth();
    const profile = session?.profile;
    const isSuperAdmin = profile?.role === 'SUPER_ADMIN';
    const canManageAccess = ['SUPER_ADMIN', 'REGION_ADMIN', 'DISTRICT_ADMIN'].includes(profile?.role ?? '');

    // Sahifa ochilgan payt: «necha kun kirmagan» hisobi uchun.
    const [openedAt] = useState(() => Date.now());
    const [filters, setFilters] = useState<UsersFilterValues>(EMPTY_FILTERS);
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(20);
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [notice, setNotice] = useState('');
    const [actionError, setActionError] = useState('');

    const [showCreate, setShowCreate] = useState(false);
    // Bitta oyna: «Ma’lumotlar» va «Rol va hududiy vakolat» yorliqlari (ikkalasi ham GET /users/:id dan).
    const [editingUser, setEditingUser] = useState<(EditableUser & AccessUser) | null>(null);
    const [editTab, setEditTab] = useState<'info' | 'access'>('info');
    const [statusUser, setStatusUser] = useState<StatusUser | null>(null);
    const [resetUser, setResetUser] = useState<ResetUser | null>(null);
    const [loadingId, setLoadingId] = useState<number | null>(null);
    const [sessionsUser, setSessionsUser] = useState<SessionsUser | null>(null);
    const [showImport, setShowImport] = useState(false);
    const [exporting, setExporting] = useState(false);
    // Ommaviy amallar: tanlanganlar (sahifalar orasida saqlanadi).
    const [selected, setSelected] = useState<Map<number, UserItem>>(new Map());
    const [bulkBusy, setBulkBusy] = useState(false);
    const [bulkResult, setBulkResult] = useState<BulkResponse | null>(null);
    const { confirm, dialog: confirmDialog } = useConfirm();

    // Har bir harf uchun serverga so‘rov yubormaslik.
    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(filters.search.trim()), 350);
        return () => window.clearTimeout(timer);
    }, [filters.search]);

    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (debouncedSearch) params.set('search', debouncedSearch);
    for (const key of ['role', 'isActive', 'regionId', 'districtId', 'schoolId', 'security', 'telegram'] as const) {
        if (filters[key]) params.set(key, filters[key]);
    }
    const query = useApiQuery<UsersResponse>(`/users?${params.toString()}`);
    const stats = useApiQuery<UsersStats>('/users/stats');

    /** Son kartochkasi bosilganda tegishli filtr yoqiladi (qayta bosilsa — o‘chadi). */
    function toggleStat(patch: Partial<UsersFilterValues>) {
        const [key, value] = Object.entries(patch)[0] as [keyof UsersFilterValues, string];
        setFilters({ ...EMPTY_FILTERS, ...(filters[key] === value ? {} : patch) });
        setPage(1);
    }

    async function load<T>(userId: number, onLoaded: (value: T) => void) {
        setActionError('');
        setLoadingId(userId);
        try {
            onLoaded(await authorizedGet<T>(`/users/${userId}`));
        } catch (error: unknown) {
            setActionError(error instanceof Error ? error.message : t('common.loadFailed'));
        } finally {
            setLoadingId(null);
        }
    }

    function canEditAccess(user: Pick<UserItem, 'id' | 'role' | 'isActive'>) {
        return (
            canManageAccess &&
            user.id !== profile?.id &&
            user.isActive &&
            user.role !== 'MAHALLA_INSPECTOR' &&
            !(profile?.role === 'REGION_ADMIN' && ['REGION_ADMIN', 'SUPER_ADMIN'].includes(user.role)) &&
            !(
                profile?.role === 'DISTRICT_ADMIN' &&
                !['USER', 'SCHOOL_ADMIN'].includes(user.role)
            )
        );
    }

    async function exportExcel() {
        setExporting(true);
        setActionError('');
        try {
            const exportParams = new URLSearchParams(params);
            exportParams.delete('page');
            exportParams.delete('limit');
            downloadBlob('foydalanuvchilar.xlsx', await authorizedGet<Blob>(`/users/export?${exportParams.toString()}`, undefined, 'blob', 300_000));
        } catch (error: unknown) {
            setActionError(error instanceof Error ? error.message : t('users.export.failed'));
        } finally {
            setExporting(false);
        }
    }

    function toggleSelected(user: UserItem) {
        setSelected((previous) => {
            const next = new Map(previous);
            if (next.has(user.id)) next.delete(user.id);
            else next.set(user.id, user);
            return next;
        });
    }

    function togglePage(users: UserItem[], select: boolean) {
        setSelected((previous) => {
            const next = new Map(previous);
            for (const user of users) {
                if (!canChangeStatus(user)) continue;
                if (select) next.set(user.id, user);
                else next.delete(user.id);
            }
            return next;
        });
    }

    async function runBulk(action: BulkAction) {
        const count = selected.size;
        const confirmed = await confirm({
            title: t(`users.bulk.confirm.${action}.title`, { count }),
            description: t(`users.bulk.confirm.${action}.text`),
            confirmLabel: t(`users.bulk.confirm.${action}.button`),
            destructive: action === 'block',
        });
        if (!confirmed) return;
        setBulkBusy(true);
        setActionError('');
        try {
            const response = await authorizedPost<BulkResponse>('/users/bulk', { action, ids: [...selected.keys()] }, 180_000);
            setBulkResult(response);
            setSelected(new Map());
            query.retry();
            stats.retry();
        } catch (error: unknown) {
            setActionError(error instanceof Error ? error.message : t('users.bulk.failed'));
        } finally {
            setBulkBusy(false);
        }
    }

    function canChangeStatus(user: UserItem) {
        return isSuperAdmin && user.id !== profile?.id && user.role !== 'SUPER_ADMIN';
    }

    function lastLogin(user: UserItem) {
        if (!user.lastLoginAt) return <span className="text-muted-foreground">{t('users.neverLoggedIn')}</span>;
        const days = Math.floor((openedAt - new Date(user.lastLoginAt).getTime()) / DAY_MS);
        return (
            <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="tabular-nums">{formatDateTime(user.lastLoginAt)}</span>
                {user.lastLoginChannel === 'telegram' && (
                    <SendHorizontal aria-label={t('users.telegram.viaTelegram')} className="size-3.5 text-primary" />
                )}
                {user.isActive && days >= 30 && <StatusBadge tone="warning">{t('users.stale', { days })}</StatusBadge>}
            </span>
        );
    }

    function telegramCell(user: UserItem) {
        return user.telegram.linked ? (
            <span className="inline-flex items-center gap-1.5 text-sm">
                <SendHorizontal aria-hidden="true" className="size-3.5 text-success" />
                {user.telegram.username ? `@${user.telegram.username}` : t('users.telegram.linked')}
            </span>
        ) : (
            <span className="text-muted-foreground">—</span>
        );
    }

    function place(user: UserItem) {
        return [user.district?.name, user.region?.name].filter(Boolean).join(', ');
    }

    function actionsMenu(user: UserItem) {
        const items = [isSuperAdmin, canEditAccess(user), canChangeStatus(user)];
        const canEdit = isSuperAdmin || canEditAccess(user);
        const canReset = canChangeStatus(user);
        if (!items.some(Boolean)) return null;

        return (
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="outline"
                        size="icon-sm"
                        className="size-8"
                        disabled={loadingId === user.id}
                        aria-label={`${t('common.actions')}: ${user.fullName || user.login}`}
                    >
                        <MoreHorizontal aria-hidden="true" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                    {canEdit && (
                        <DropdownMenuItem
                            onSelect={() =>
                                void load<EditableUser & AccessUser>(user.id, (loaded) => {
                                    setEditTab(isSuperAdmin ? 'info' : 'access');
                                    setEditingUser(loaded);
                                })
                            }
                        >
                            <Pencil aria-hidden="true" />
                            {t('common.edit')}
                        </DropdownMenuItem>
                    )}
                    {canReset && (
                        <DropdownMenuItem onSelect={() => setResetUser({ id: user.id, login: user.login, fullName: user.fullName })}>
                            <KeyRound aria-hidden="true" />
                            {t('users.reset.menu')}
                        </DropdownMenuItem>
                    )}
                    {isSuperAdmin && (
                        <DropdownMenuItem onSelect={() => setSessionsUser({ id: user.id, login: user.login, fullName: user.fullName })}>
                            <MonitorSmartphone aria-hidden="true" />
                            {t('users.sessions.menu')}
                        </DropdownMenuItem>
                    )}
                    {canChangeStatus(user) && (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                variant={user.isActive ? 'destructive' : 'default'}
                                onSelect={() => setStatusUser(user)}
                            >
                                {user.isActive ? <Ban aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
                                {user.isActive ? t('users.status.block') : t('users.status.activate')}
                            </DropdownMenuItem>
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        );
    }

    function statusBadge(user: UserItem) {
        return (
            <div className="flex flex-wrap gap-1">
                <StatusBadge tone={user.isActive ? 'success' : 'danger'}>{user.isActive ? t('users.active') : t('users.blocked')}</StatusBadge>
                {user.isActive && user.mustChangePassword && <StatusBadge tone="warning">{t('users.mustChange')}</StatusBadge>}
            </div>
        );
    }

    const data = query.data;

    return (
        <div className="w-full min-w-0 space-y-6">
            <PageHeader
                eyebrow={t('nav.groups.system')}
                title={t('users.title')}
                description={t('users.subtitle')}
                actions={
                    <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                        <Button type="button" variant="outline" className="bg-card" disabled={exporting} onClick={() => void exportExcel()}>
                            {exporting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" />}
                            {t('users.export.button')}
                        </Button>
                        <Button type="button" variant="outline" className="bg-card" onClick={() => setShowImport(true)}>
                            <FileUp aria-hidden="true" />
                            {t('users.import.button')}
                        </Button>
                        <Button
                            type="button"
                            onClick={() => {
                                setShowCreate(true);
                                setNotice('');
                            }}
                        >
                            <Plus aria-hidden="true" />
                            {t('users.add')}
                        </Button>
                    </div>
                }
            />

            {stats.data && (
                <div role="group" aria-label={t('users.stats.title')} className="flex flex-wrap gap-2">
                    {(
                        [
                            { key: 'never', value: stats.data.never, patch: { security: 'never' } as const, warn: true },
                            { key: 'inactive30', value: stats.data.inactive30, patch: { security: 'inactive30' } as const, warn: true },
                            { key: 'tempPassword', value: stats.data.tempPassword, patch: { security: 'tempPassword' } as const, warn: true },
                            { key: 'noTelegram', value: stats.data.noTelegram, patch: { telegram: 'notLinked' } as const, warn: false },
                            { key: 'blocked', value: stats.data.blocked, patch: { isActive: 'false' } as const, warn: false },
                        ] as const
                    ).map((chip) => {
                        const [field, fieldValue] = Object.entries(chip.patch)[0] as [keyof UsersFilterValues, string];
                        const active = filters[field] === fieldValue;
                        return (
                            <button
                                key={chip.key}
                                type="button"
                                aria-pressed={active}
                                disabled={chip.value === 0 && !active}
                                onClick={() => toggleStat(chip.patch)}
                                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 ${
                                    active ? 'border-primary bg-primary/10 font-semibold' : 'bg-card hover:bg-muted/50'
                                }`}
                            >
                                <span>{t(`users.stats.${chip.key}`)}</span>
                                <span
                                    className={`rounded-full px-1.5 text-xs font-bold tabular-nums ${
                                        chip.warn && chip.value > 0 ? 'bg-warning/25 text-foreground' : 'bg-muted text-muted-foreground'
                                    }`}
                                >
                                    {chip.value}
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}

            <UsersFilters
                value={filters}
                onChange={(next) => {
                    setFilters(next);
                    setPage(1);
                }}
                onReset={() => {
                    setFilters(EMPTY_FILTERS);
                    setPage(1);
                }}
            />

            {notice && <SuccessNotice>{notice}</SuccessNotice>}
            {actionError && <ErrorState message={actionError} />}

            {query.loading ? (
                <LoadingState label={t('users.loading')} />
            ) : query.error ? (
                <ErrorState message={query.error} onRetry={query.retry} />
            ) : !data || data.data.length === 0 ? (
                <EmptyState icon={UserCog} title={t('users.emptyTitle')} description={t('users.empty')} />
            ) : (
                <>
                    <ul className="grid list-none gap-3 sm:grid-cols-2 xl:hidden">
                        {data.data.map((user) => (
                            <li key={user.id}>
                                <Card size="sm" className="flex-row items-center gap-3 px-4">
                                    {isSuperAdmin && (
                                        <input
                                            type="checkbox"
                                            aria-label={t('users.bulk.select', { name: user.fullName || user.login })}
                                            disabled={!canChangeStatus(user)}
                                            checked={selected.has(user.id)}
                                            onChange={() => toggleSelected(user)}
                                            className="size-4 shrink-0 accent-[var(--primary)]"
                                        />
                                    )}
                                    <Avatar size="lg">
                                        <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">{initials(user)}</AvatarFallback>
                                    </Avatar>
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <p className="truncate font-semibold">{user.fullName || user.login}</p>
                                        <p className="truncate text-xs text-muted-foreground">
                                            @{user.login} · {t(`roles.${user.role}`)}
                                        </p>
                                        {user.phoneNumber && <p className="truncate text-xs text-muted-foreground tabular-nums">{user.phoneNumber}</p>}
                                        {user.school && <p className="truncate text-xs text-muted-foreground">{user.school.name}</p>}
                                        <p className="text-xs">
                                            {t('users.lastLogin')}: {lastLogin(user)}
                                        </p>
                                        {user.telegram.linked && <p className="text-xs">{telegramCell(user)}</p>}
                                        {statusBadge(user)}
                                    </div>
                                    {actionsMenu(user)}
                                </Card>
                            </li>
                        ))}
                    </ul>

                    <Card className="hidden py-0 xl:flex">
                        <Table className="min-w-[940px] 2xl:min-w-[1080px]">
                            <TableHeader className="bg-muted/50">
                                <TableRow className="hover:bg-transparent">
                                    {isSuperAdmin && (
                                        <TableHead className="w-10 pl-5">
                                            <input
                                                type="checkbox"
                                                aria-label={t('users.bulk.selectPage')}
                                                checked={data.data.some(canChangeStatus) && data.data.filter(canChangeStatus).every((user) => selected.has(user.id))}
                                                onChange={(event) => togglePage(data.data, event.target.checked)}
                                                className="size-4 accent-[var(--primary)]"
                                            />
                                        </TableHead>
                                    )}
                                    <TableHead className={isSuperAdmin ? '' : 'pl-5'}>{t('common.fullName')}</TableHead>
                                    <TableHead>{t('profile.login')}</TableHead>
                                    <TableHead>{t('users.phone')}</TableHead>
                                    <TableHead>{t('users.role')}</TableHead>
                                    <TableHead>{t('common.school')}</TableHead>
                                    <TableHead>{t('users.lastLogin')}</TableHead>
                                    <TableHead className="hidden 2xl:table-cell">{t('users.telegram.title')}</TableHead>
                                    <TableHead>{t('common.status')}</TableHead>
                                    <TableHead className="w-16 pr-5 text-right">
                                        <span className="sr-only">{t('common.actions')}</span>
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.data.map((user) => (
                                    <TableRow key={user.id}>
                                        {isSuperAdmin && (
                                            <TableCell className="w-10 pl-5">
                                                <input
                                                    type="checkbox"
                                                    aria-label={t('users.bulk.select', { name: user.fullName || user.login })}
                                                    disabled={!canChangeStatus(user)}
                                                    checked={selected.has(user.id)}
                                                    onChange={() => toggleSelected(user)}
                                                    className="size-4 accent-[var(--primary)]"
                                                />
                                            </TableCell>
                                        )}
                                        <TableCell className={isSuperAdmin ? '' : 'pl-5'}>
                                            <div className="flex items-center gap-3">
                                                <Avatar>
                                                    <AvatarFallback className="bg-primary/10 text-[11px] font-bold text-primary">{initials(user)}</AvatarFallback>
                                                </Avatar>
                                                <span className="font-semibold">{user.fullName || '—'}</span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="font-mono text-xs">{user.login}</TableCell>
                                        <TableCell className="text-sm tabular-nums whitespace-nowrap">{user.phoneNumber ?? '—'}</TableCell>
                                        <TableCell>{t(`roles.${user.role}`)}</TableCell>
                                        <TableCell className="max-w-60 whitespace-normal">
                                            {user.school?.name ?? '—'}
                                            {place(user) && <span className="block text-xs text-muted-foreground">{place(user)}</span>}
                                        </TableCell>
                                        <TableCell className="text-sm">
                                            {lastLogin(user)}
                                            {user.telegram.linked && <span className="mt-0.5 block text-xs 2xl:hidden">{telegramCell(user)}</span>}
                                        </TableCell>
                                        <TableCell className="hidden 2xl:table-cell">{telegramCell(user)}</TableCell>
                                        <TableCell>{statusBadge(user)}</TableCell>
                                        <TableCell className="pr-5 text-right">{actionsMenu(user)}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Card>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <Pagination
                            className="flex-1"
                            page={data.page}
                            totalPages={Math.max(1, data.totalPages)}
                            onPageChange={setPage}
                            total={data.total}
                            pageSize={data.limit}
                            shownCount={data.data.length}
                        />
                        <div className="flex items-center justify-center gap-2">
                            <span className="text-sm text-muted-foreground">{t('attendance.perPage')}</span>
                            <SelectField
                                value={String(limit)}
                                onValueChange={(value) => {
                                    setLimit(Number(value));
                                    setPage(1);
                                }}
                                options={['10', '20', '50', '100'].map((value) => ({ value, label: value }))}
                                aria-label={t('attendance.perPage')}
                                className="h-10 w-20"
                            />
                        </div>
                    </div>
                </>
            )}

            {isSuperAdmin && selected.size > 0 && (
                <div
                    role="region"
                    aria-label={t('users.bulk.bar')}
                    className="sticky bottom-20 z-20 flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-3 shadow-lg xl:bottom-4"
                >
                    <span className="mr-auto text-sm font-semibold">{t('users.bulk.selected', { count: selected.size })}</span>
                    <Button type="button" size="sm" variant="outline" disabled={bulkBusy} onClick={() => void runBulk('reset-password')}>
                        <KeyRound aria-hidden="true" />
                        {t('users.reset.menu')}
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={bulkBusy} onClick={() => void runBulk('activate')}>
                        <CheckCircle2 aria-hidden="true" />
                        {t('users.status.activate')}
                    </Button>
                    <Button type="button" size="sm" variant="destructive" disabled={bulkBusy} onClick={() => void runBulk('block')}>
                        {bulkBusy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Ban aria-hidden="true" />}
                        {t('users.status.block')}
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" disabled={bulkBusy} aria-label={t('users.bulk.clear')} onClick={() => setSelected(new Map())}>
                        <X aria-hidden="true" />
                    </Button>
                </div>
            )}

            {confirmDialog}
            <UserSessionsDialog user={sessionsUser} onClose={() => setSessionsUser(null)} />
            <ImportUsersDialog
                open={showImport}
                onOpenChange={setShowImport}
                onImported={() => {
                    query.retry();
                    stats.retry();
                }}
            />
            <BulkResultDialog
                open={bulkResult !== null}
                onClose={() => setBulkResult(null)}
                title={t(`users.bulk.done.${bulkResult?.action ?? 'block'}`)}
                summary={t('users.bulk.summary', { ok: bulkResult?.succeeded ?? 0, total: bulkResult?.total ?? 0 })}
                rows={bulkResult?.results ?? []}
                withPasswords={bulkResult?.action === 'reset-password'}
                csvName="yangi-parollar.csv"
            />

            <Dialog open={showCreate} onOpenChange={setShowCreate}>
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{t('users.createTitle')}</DialogTitle>
                        <DialogDescription>{t('users.createHint')}</DialogDescription>
                    </DialogHeader>
                    <CreateUserForm
                        onCreated={() => {
                            setShowCreate(false);
                            setNotice(t('users.created'));
                            query.retry();
                        }}
                        onCancel={() => setShowCreate(false)}
                    />
                </DialogContent>
            </Dialog>

            <Dialog open={editingUser !== null} onOpenChange={(open) => !open && setEditingUser(null)}>
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{t('users.editTitle')}</DialogTitle>
                        <DialogDescription>@{editingUser?.login}</DialogDescription>
                    </DialogHeader>
                    {editingUser && (
                        <Tabs value={editTab} onValueChange={(value) => setEditTab(value as 'info' | 'access')}>
                            {isSuperAdmin && canEditAccess(editingUser) && (
                                <TabsList>
                                    <TabsTrigger value="info">{t('users.tabInfo')}</TabsTrigger>
                                    <TabsTrigger value="access">{t('users.access.title')}</TabsTrigger>
                                </TabsList>
                            )}
                            {isSuperAdmin && (
                                <TabsContent value="info">
                                    <EditUserForm
                                        key={`info-${editingUser.id}`}
                                        user={editingUser}
                                        onCancel={() => setEditingUser(null)}
                                        onUpdated={() => {
                                            setEditingUser(null);
                                            setNotice(t('users.updated'));
                                            query.retry();
                                        }}
                                    />
                                </TabsContent>
                            )}
                            {canEditAccess(editingUser) && (
                                <TabsContent value="access">
                                    <p className="mb-3 text-xs text-muted-foreground">{t('users.access.hint')}</p>
                                    <UserAccessForm
                                        key={`access-${editingUser.id}`}
                                        user={editingUser}
                                        onCancel={() => setEditingUser(null)}
                                        onUpdated={() => {
                                            setEditingUser(null);
                                            setNotice(t('users.access.updated'));
                                            query.retry();
                                        }}
                                    />
                                </TabsContent>
                            )}
                        </Tabs>
                    )}
                </DialogContent>
            </Dialog>
            <ResetPasswordDialog user={resetUser} onClose={() => setResetUser(null)} />
            <UserStatusDialog
                user={statusUser}
                onClose={() => setStatusUser(null)}
                onUpdated={(message) => {
                    setNotice(message);
                    query.retry();
                }}
            />
        </div>
    );
}
