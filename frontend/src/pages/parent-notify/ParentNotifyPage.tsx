import { useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import {
    Bot,
    CreditCard,
    MessageSquareText,
    RefreshCw,
    School as SchoolIcon,
    Send,
    ScrollText,
    Stethoscope,
    Users,
} from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/common/PageHeader';
import { BillingSection } from '@/components/parent-notify/billing/BillingSection';
import { BotTab } from '@/components/parent-notify/BotTab';
import { BroadcastForm } from '@/components/parent-notify/BroadcastForm';
import { ParentChildrenAdmin } from '@/components/parent-notify/ParentChildrenAdmin';
import { ParentDiagnose } from '@/components/parent-notify/ParentDiagnose';
import { ParentFeedbackAdmin } from '@/components/parent-notify/ParentFeedbackAdmin';
import { ParentJournal } from '@/components/parent-notify/ParentJournal';
import { ParentSummaryStrip } from '@/components/parent-notify/ParentSummaryStrip';
import { SchoolsTab } from '@/components/parent-notify/SchoolsTab';
import { botHealth, botNeedsAttention, useParentSummary } from '@/components/parent-notify/useParentSummary';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApiQuery } from '@/hooks/useApiQuery';
import { cn } from '@/lib/utils';
import type { School } from '@/types/school';

type TabId = 'send' | 'log' | 'feedback' | 'parents' | 'billing' | 'schools' | 'bot' | 'diagnose';

/** Sahifa shu bo‘limdan ochiladi: avval holat va jurnal, keyin boshqa ishlar. */
const DEFAULT_TAB: TabId = 'log';

interface TabDef {
    id: TabId;
    icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}

/** Bo‘limlar mantiqiy guruhlarga bo‘lingan: xabarlar, ota-onalar, tizim. */
const GROUPS: { id: 'messages' | 'parents' | 'system'; tabs: TabDef[] }[] = [
    {
        id: 'messages',
        tabs: [
            { id: 'log', icon: ScrollText },
            { id: 'send', icon: Send },
            { id: 'feedback', icon: MessageSquareText },
        ],
    },
    {
        id: 'parents',
        tabs: [
            { id: 'parents', icon: Users },
            { id: 'billing', icon: CreditCard },
        ],
    },
    {
        id: 'system',
        tabs: [
            { id: 'schools', icon: SchoolIcon },
            { id: 'bot', icon: Bot },
            { id: 'diagnose', icon: Stethoscope },
        ],
    },
];

const ALL_TABS = GROUPS.flatMap((group) => group.tabs.map((tab) => tab.id));

/** Bo‘lim nomi yonidagi son (yangi murojaatlar, tasdiqlash kutayotganlar). */
interface TabBadge {
    count: number;
    tone: 'primary' | 'warning';
    /** Ekran o‘qigich va sichqoncha uchun to‘liq matn. */
    label: string;
}

function CountBadge({ badge, active }: { badge: TabBadge; active: boolean }) {
    return (
        <span
            title={badge.label}
            className={cn(
                'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[0.7rem] leading-none font-bold tabular-nums',
                active
                    ? 'bg-white/25 text-white'
                    : badge.tone === 'warning'
                      ? 'bg-warning/20 text-[color-mix(in_oklch,var(--warning),var(--foreground)_62%)]'
                      : 'bg-primary/12 text-primary',
            )}
        >
            <span aria-hidden="true">{badge.count > 99 ? '99+' : badge.count}</span>
            <span className="sr-only">{badge.label}</span>
        </span>
    );
}

/** Qizil nuqta: bo‘limda e’tibor talab qiladigan holat bor. */
function AlertDot({ label }: { label: string }) {
    return (
        <>
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-destructive" />
            <span className="sr-only">{label}</span>
        </>
    );
}

interface NavState {
    badge: TabBadge | null;
    alert: string | null;
}

function NavButton({ tab, active, state, onSelect, label }: { tab: TabDef; active: boolean; state: NavState; onSelect: () => void; label: ReactNode }) {
    const Icon = tab.icon;
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                active ? 'bg-brand-gradient text-white shadow-md' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
        >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span className="flex-1">{label}</span>
            {state.badge && <CountBadge badge={state.badge} active={active} />}
            {state.alert && <AlertDot label={state.alert} />}
        </button>
    );
}

/** Ota-onalar bilan aloqa (Telegram): tepada qisqa ko‘rinish, guruhlangan bo‘limlar, pastda tanlangan bo‘lim (Bosh administrator). */
export function ParentNotifyPage() {
    const { t } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();
    const requested = searchParams.get('tab') as TabId | null;
    const tab: TabId = requested && ALL_TABS.includes(requested) ? requested : DEFAULT_TAB;
    const summary = useParentSummary();
    const allSchools = useApiQuery<School[]>('/schools');
    const [nonce, setNonce] = useState(0);

    function select(next: TabId) {
        setSearchParams(next === DEFAULT_TAB ? {} : { tab: next }, { replace: true });
    }

    function refresh() {
        summary.refresh();
        setNonce((value) => value + 1);
    }

    /** Har bir bo‘lim nomining yonidagi son va ogohlantirish nuqtasi. */
    function navState(id: TabId): NavState {
        if (id === 'feedback' && summary.newFeedback) {
            return { badge: { count: summary.newFeedback, tone: 'primary', label: t('parentAdmin.badge.feedback', { count: summary.newFeedback }) }, alert: null };
        }
        if (id === 'parents' && summary.pendingApprovals) {
            return { badge: { count: summary.pendingApprovals, tone: 'warning', label: t('parentAdmin.badge.parents', { count: summary.pendingApprovals }) }, alert: null };
        }
        if (id === 'bot' && botNeedsAttention(botHealth(summary.status.data))) {
            return { badge: null, alert: t('parentAdmin.badge.bot') };
        }
        return { badge: null, alert: null };
    }

    const content: Record<TabId, ReactNode> = {
        send: <BroadcastForm />,
        log: <ParentJournal />,
        feedback: <ParentFeedbackAdmin onChanged={summary.refreshCounts} />,
        parents: <ParentChildrenAdmin initialLinkId={Number(searchParams.get('link')) || null} onChanged={summary.refreshCounts} />,
        billing: <BillingSection />,
        schools: <SchoolsTab />,
        bot: <BotTab status={summary.status} />,
        diagnose: (
            <ParentDiagnose schools={(allSchools.data ?? []).map((school) => ({ schoolId: school.id, name: school.name, district: school.district.name }))} />
        ),
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('parentAdmin.title')}
                description={t('parentAdmin.description')}
                actions={
                    <Button type="button" variant="outline" onClick={refresh}>
                        <RefreshCw aria-hidden="true" />
                        {t('parentAdmin.refresh')}
                    </Button>
                }
            />

            <ParentSummaryStrip summary={summary} onOpen={select} />

            <nav aria-label={t('parentAdmin.title')} className="rounded-2xl border bg-card p-2">
                {/* Telefonda: tanlangan bo‘lim doim ko‘rinib turadigan ochiladigan ro‘yxat. */}
                <div className="md:hidden">
                    <Select value={tab} onValueChange={(next) => select(next as TabId)}>
                        <SelectTrigger aria-label={t('parentAdmin.picker')} className="h-11 w-full min-w-0 font-medium">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper">
                            {GROUPS.map((group) => (
                                <SelectGroup key={group.id}>
                                    <SelectLabel className="text-[0.66rem] font-bold tracking-[0.12em] uppercase">{t(`parentAdmin.groups.${group.id}`)}</SelectLabel>
                                    {group.tabs.map((item) => {
                                        const Icon = item.icon;
                                        const state = navState(item.id);
                                        return (
                                            <SelectItem key={item.id} value={item.id}>
                                                <Icon aria-hidden="true" className="size-4" />
                                                <span>{t(`parentAdmin.tabs.${item.id}`)}</span>
                                                {state.badge && <CountBadge badge={state.badge} active={false} />}
                                                {state.alert && <AlertDot label={state.alert} />}
                                            </SelectItem>
                                        );
                                    })}
                                </SelectGroup>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                {/* Planshet va kompyuterda: guruhlangan tugmalar. */}
                <div className="hidden gap-2 md:flex md:flex-wrap">
                    {GROUPS.map((group) => (
                        <div key={group.id} className="flex shrink-0 items-center gap-1 rounded-xl bg-muted/40 p-1">
                            <span className="px-2 text-[0.66rem] font-bold tracking-[0.12em] whitespace-nowrap text-muted-foreground uppercase">
                                {t(`parentAdmin.groups.${group.id}`)}
                            </span>
                            {group.tabs.map((item) => (
                                <NavButton
                                    key={item.id}
                                    tab={item}
                                    active={tab === item.id}
                                    state={navState(item.id)}
                                    onSelect={() => select(item.id)}
                                    label={t(`parentAdmin.tabs.${item.id}`)}
                                />
                            ))}
                        </div>
                    ))}
                </div>
            </nav>

            <section key={`${tab}:${nonce}`} aria-label={t(`parentAdmin.tabs.${tab}`)} className="min-w-0 space-y-6">
                {content[tab]}
            </section>
        </div>
    );
}
