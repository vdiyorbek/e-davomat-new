import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Brain, CreditCard, Database, History as HistoryIcon, RotateCcw, Search, Send, SlidersHorizontal, Radio, X } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Pagination } from '@/components/common/Pagination';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedDelete, authorizedPut } from '@/lib/auth-session';
import { formatDateTime } from '@/lib/date';
import { BillingConfigCard } from '@/components/system-settings/BillingConfigCard';
import { AiConfigCard } from '@/components/system-settings/AiConfigCard';
import { TelegramConfigCard } from '@/components/system-settings/TelegramConfigCard';
import { EventCompactionCard } from '@/components/system-settings/EventCompactionCard';
import type { SettingGroup, SystemSetting, SystemSettingHistory } from '@/types/system-settings';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

type TabId = 'general' | 'terminals' | 'data' | 'telegram' | 'ai' | 'billing' | 'history';

/** Bo‘limlar: har bir yorliqda mavzusiga oid sozlama guruhlari. */
const TABS: { id: TabId; groups: SettingGroup[]; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>; nav: 'main' | 'integrations' | 'log' }[] = [
    { id: 'general', groups: ['calendar', 'live'], icon: SlidersHorizontal, nav: 'main' },
    { id: 'terminals', groups: ['push', 'lag', 'photos', 'sync'], icon: Radio, nav: 'main' },
    { id: 'data', groups: ['events'], icon: Database, nav: 'main' },
    { id: 'telegram', groups: ['telegram'], icon: Send, nav: 'integrations' },
    { id: 'ai', groups: [], icon: Brain, nav: 'integrations' },
    { id: 'billing', groups: [], icon: CreditCard, nav: 'integrations' },
    { id: 'history', groups: [], icon: HistoryIcon, nav: 'log' },
];
const NAV_GROUPS = ['main', 'integrations', 'log'] as const;

function displayValue(value: number | boolean, yes: string, no: string): string {
    return typeof value === 'boolean' ? (value ? yes : no) : String(value);
}

function SettingRow({ setting, onChanged }: { setting: SystemSetting; onChanged: (next: SystemSetting) => void }) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<string | boolean>(typeof setting.value === 'boolean' ? setting.value : String(setting.value));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { confirm, dialog } = useConfirm();

    const current = typeof setting.value === 'boolean' ? setting.value : String(setting.value);
    const changed = draft !== current;
    const unit = setting.unit ? t(`systemSettings.units.${setting.unit}`) : '';

    async function save() {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            const value = typeof draft === 'boolean' ? draft : Number(draft);
            const next = await authorizedPut<SystemSetting>(`/system-settings/${setting.key}`, { value });
            setDraft(typeof next.value === 'boolean' ? next.value : String(next.value));
            onChanged(next);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('systemSettings.saveFailed'));
        } finally {
            setBusy(false);
        }
    }

    async function reset() {
        if (busy) return;
        if (!(await confirm({ title: t('systemSettings.confirmReset'), confirmLabel: t('systemSettings.reset') }))) return;
        setBusy(true);
        setError('');
        try {
            const next = await authorizedDelete<SystemSetting>(`/system-settings/${setting.key}`);
            setDraft(typeof next.value === 'boolean' ? next.value : String(next.value));
            onChanged(next);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('systemSettings.saveFailed'));
        } finally {
            setBusy(false);
        }
    }

    const inputId = `setting-${setting.key}`;

    return (
        <li className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor={inputId} className="text-sm font-semibold">
                        {t(`systemSettings.items.${setting.key}.label`)}
                    </Label>
                    <StatusBadge tone={setting.overridden ? 'primary' : 'neutral'} dot={false}>
                        {setting.overridden ? t('systemSettings.changed') : t('systemSettings.standard')}
                    </StatusBadge>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">{t(`systemSettings.items.${setting.key}.hint`)}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                    {t('systemSettings.defaultIs', { value: `${displayValue(setting.default, t('systemSettings.on'), t('systemSettings.off'))}${unit ? ` ${unit}` : ''}` })}
                    {setting.type === 'int' && setting.min !== null && setting.max !== null && ` · ${t('systemSettings.range', { min: setting.min, max: setting.max })}`}
                </p>
                {setting.overridden && setting.updatedAt && (
                    <p className="text-xs text-muted-foreground">
                        {t('systemSettings.changedBy', {
                            who: setting.updatedBy ? (setting.updatedBy.name ?? setting.updatedBy.login) : '—',
                            date: formatDateTime(setting.updatedAt),
                        })}
                    </p>
                )}
                {error && (
                    <p role="alert" className="text-xs text-destructive">
                        {error}
                    </p>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {setting.type === 'bool' ? (
                    <div className="flex items-center gap-2">
                        <Switch id={inputId} checked={draft === true} onCheckedChange={(checked) => setDraft(checked)} disabled={busy} />
                        <span className="min-w-20 text-sm">{draft === true ? t('systemSettings.on') : t('systemSettings.off')}</span>
                    </div>
                ) : (
                    <div className="flex items-center gap-2">
                        <Input
                            id={inputId}
                            type="number"
                            inputMode="numeric"
                            min={setting.min ?? undefined}
                            max={setting.max ?? undefined}
                            step={1}
                            value={String(draft)}
                            onChange={(event) => setDraft(event.target.value)}
                            disabled={busy}
                            className="h-9 w-32 tabular-nums"
                        />
                        {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
                    </div>
                )}
                <Button type="button" size="sm" onClick={() => void save()} disabled={busy || !changed || draft === ''}>
                    {busy ? t('common.saving') : t('common.save')}
                </Button>
                {setting.overridden && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => void reset()} disabled={busy}>
                        <RotateCcw aria-hidden="true" />
                        {t('systemSettings.reset')}
                    </Button>
                )}
                {dialog}
            </div>
        </li>
    );
}

function History() {
    const { t } = useTranslation();
    return (
        <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 className="font-heading text-base font-bold">{t('systemSettings.history.title')}</h2>
            <HistoryTable />
        </section>
    );
}

function HistoryTable() {
    const { t } = useTranslation();
    const query = useApiQuery<SystemSettingHistory[]>('/system-settings/history?limit=200');
    const [page, setPage] = useState(1);
    const [size, setSize] = useState(10);
    if (query.loading) return <LoadingState rows={3} />;
    if (query.error) return <ErrorState message={query.error} onRetry={query.retry} />;
    const rows = query.data ?? [];
    if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t('systemSettings.history.empty')}</p>;
    const totalPages = Math.max(Math.ceil(rows.length / size), 1);
    const current = Math.min(page, totalPages);
    const visible = rows.slice((current - 1) * size, current * size);
    const show = (value: string | null) => (value === null ? t('systemSettings.history.standard') : value === 'true' ? t('systemSettings.on') : value === 'false' ? t('systemSettings.off') : value);
    return (
        <div className="overflow-x-auto">
            <Table className="w-full min-w-[520px] text-sm">
                <TableHeader>
                    <TableRow className="text-left text-xs text-muted-foreground">
                        <TableHead className="py-2 pr-3 font-medium">{t('systemSettings.history.date')}</TableHead>
                        <TableHead className="py-2 pr-3 font-medium">{t('systemSettings.history.setting')}</TableHead>
                        <TableHead className="py-2 pr-3 font-medium">{t('systemSettings.history.change')}</TableHead>
                        <TableHead className="py-2 font-medium">{t('systemSettings.history.who')}</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {visible.map((row) => (
                        <TableRow key={row.id} className="border-t">
                            <TableCell className="py-2 pr-3 whitespace-nowrap tabular-nums">{formatDateTime(row.changedAt)}</TableCell>
                            <TableCell className="py-2 pr-3">{t(`systemSettings.items.${row.key}.label`, { defaultValue: row.key })}</TableCell>
                            <TableCell className="py-2 pr-3 tabular-nums">
                                {show(row.oldValue)} → {show(row.newValue)}
                            </TableCell>
                            <TableCell className="py-2">{row.changedBy ? (row.changedBy.name ?? row.changedBy.login) : '—'}</TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
            <Pagination
                page={current}
                totalPages={totalPages}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                    setSize(next);
                    setPage(1);
                }}
                total={rows.length}
                pageSize={size}
                shownCount={visible.length}
                label={t('systemSettings.history.title')}
            />
        </div>
    );
}

export function SystemSettingsPage() {
    const { t } = useTranslation();
    const query = useApiQuery<SystemSetting[]>('/system-settings');
    // Saqlangan qiymat serverdan qaytadi; ro‘yxatni to‘liq qayta yuklamasdan yangilaymiz.
    const [updated, setUpdated] = useState<Record<string, SystemSetting>>({});
    const [search, setSearch] = useState('');
    const [searchParams, setSearchParams] = useSearchParams();
    const requested = searchParams.get('tab');
    const tab: TabId = TABS.some((item) => item.id === requested) ? (requested as TabId) : 'general';
    const all = (query.data ?? []).map((setting) => updated[setting.key] ?? setting);
    const needle = search.trim().toLowerCase();

    function renderRows(items: SystemSetting[]) {
        return (
            <ul className="mt-2 list-none divide-y">
                {items.map((setting) => (
                    <SettingRow
                        // Qiymat serverdan o‘zgarganda qator holati yangilanishi uchun.
                        key={`${setting.key}:${String(setting.value)}:${setting.overridden}`}
                        setting={setting}
                        onChanged={(next) => setUpdated((prev) => ({ ...prev, [next.key]: next }))}
                    />
                ))}
            </ul>
        );
    }

    function renderGroups(groups: SettingGroup[]) {
        return groups.map((group) => {
            const items = all.filter((setting) => setting.group === group);
            if (items.length === 0) return null;
            return (
                <section key={group} aria-labelledby={`group-${group}`} className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
                    <h2 id={`group-${group}`} className="font-heading text-base font-bold">
                        {t(`systemSettings.groups.${group}.title`)}
                    </h2>
                    <p className="text-xs text-muted-foreground">{t(`systemSettings.groups.${group}.description`)}</p>
                    {renderRows(items)}
                </section>
            );
        });
    }

    // Qidiruv: barcha sozlamalar bo‘yicha (nom, izoh va kalit).
    const found = needle
        ? all.filter((setting) =>
              `${t(`systemSettings.items.${setting.key}.label`)} ${t(`systemSettings.items.${setting.key}.hint`)} ${setting.key}`.toLowerCase().includes(needle),
          )
        : [];

    // Yorliq yonida: standartdan o‘zgartirilgan sozlamalar soni.
    const changedCount = (groups: SettingGroup[]) => all.filter((setting) => groups.includes(setting.group) && setting.overridden).length;

    const content: Record<TabId, ReactNode> = {
        general: renderGroups(['calendar', 'live']),
        terminals: renderGroups(['push', 'lag', 'photos', 'sync']),
        data: (
            <>
                {renderGroups(['events'])}
                <EventCompactionCard />
            </>
        ),
        telegram: (
            <>
                <TelegramConfigCard />
                {renderGroups(['telegram'])}
            </>
        ),
        ai: <AiConfigCard />,
        billing: <BillingConfigCard />,
        history: <History />,
    };

    return (
        <div className="w-full min-w-0 space-y-5 sm:space-y-6">
            <PageHeader eyebrow={t('systemSettings.eyebrow')} title={t('systemSettings.title')} description={t('systemSettings.description')} />

            {query.loading && <LoadingState rows={6} />}
            {query.error && <ErrorState message={query.error} onRetry={query.retry} />}

            {!query.loading && !query.error && (
                <div className="space-y-5">
                    <nav aria-label={t('systemSettings.tabs.tabsLabel')} className="rounded-2xl border bg-card p-2">
                        <div className="flex gap-2 overflow-x-auto md:flex-wrap md:overflow-visible">
                            {NAV_GROUPS.map((nav) => (
                                <div key={nav} className="flex shrink-0 items-center gap-1 rounded-xl bg-muted/40 p-1">
                                    <span className="px-2 text-[0.66rem] font-bold tracking-[0.12em] whitespace-nowrap text-muted-foreground uppercase">
                                        {t(`systemSettings.nav.${nav}`)}
                                    </span>
                                    {TABS.filter((item) => item.nav === nav).map((item) => {
                                        const changed = changedCount(item.groups);
                                        const Icon = item.icon;
                                        const active = !needle && tab === item.id;
                                        return (
                                            <button
                                                key={item.id}
                                                type="button"
                                                aria-current={active ? 'page' : undefined}
                                                onClick={() => {
                                                    setSearch('');
                                                    setSearchParams(item.id === 'general' ? {} : { tab: item.id }, { replace: true });
                                                }}
                                                className={cn(
                                                    'flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                                                    active ? 'bg-brand-gradient text-white shadow-md' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                                )}
                                            >
                                                <Icon aria-hidden="true" className="size-4 shrink-0" />
                                                <span className="flex-1">{t(`systemSettings.tabs.${item.id}`)}</span>
                                                {changed > 0 && (
                                                    <span className={cn('rounded-full px-1.5 text-[11px] font-semibold tabular-nums', active ? 'bg-white/25 text-white' : 'bg-primary/15 text-primary')}>
                                                        {changed}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            ))}
                        </div>
                    </nav>

                    <div className="min-w-0 space-y-5">
                        <div className="relative">
                            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                value={search}
                                onChange={(event) => setSearch(event.target.value)}
                                placeholder={t('systemSettings.searchPlaceholder')}
                                aria-label={t('systemSettings.searchPlaceholder')}
                                className="pr-10 pl-9"
                            />
                            {search && (
                                <button
                                    type="button"
                                    onClick={() => setSearch('')}
                                    aria-label={t('systemSettings.searchClear')}
                                    className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-muted"
                                >
                                    <X aria-hidden="true" className="size-4" />
                                </button>
                            )}
                        </div>

                        {needle ? (
                            <section className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5" aria-live="polite">
                                <h2 className="font-heading text-base font-bold">{t('systemSettings.searchResults', { count: found.length })}</h2>
                                {found.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t('systemSettings.searchEmpty')}</p> : renderRows(found)}
                            </section>
                        ) : (
                            <section key={tab} aria-label={t(`systemSettings.tabs.${tab}`)} className="space-y-5">
                                {content[tab]}
                            </section>
                        )}
                    </div>
                </div>
            )}

            <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">{t('systemSettings.secretsNote')}</p>
        </div>
    );
}
