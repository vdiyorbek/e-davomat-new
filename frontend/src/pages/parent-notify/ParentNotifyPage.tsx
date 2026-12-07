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
import type { BotStatus } from '@/components/parent-notify/BotTab';
import { BroadcastForm } from '@/components/parent-notify/BroadcastForm';
import { ParentChildrenAdmin } from '@/components/parent-notify/ParentChildrenAdmin';
import { ParentDiagnose } from '@/components/parent-notify/ParentDiagnose';
import { ParentFeedbackAdmin } from '@/components/parent-notify/ParentFeedbackAdmin';
import { ParentJournal } from '@/components/parent-notify/ParentJournal';
import { SchoolsTab } from '@/components/parent-notify/SchoolsTab';
import { Button } from '@/components/ui/button';
import { useApiQuery } from '@/hooks/useApiQuery';
import { cn } from '@/lib/utils';
import type { School } from '@/types/school';

type TabId = 'send' | 'log' | 'feedback' | 'parents' | 'billing' | 'schools' | 'bot' | 'diagnose';

interface TabDef {
    id: TabId;
    icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}

/** Bo‘limlar mantiqiy guruhlarga bo‘lingan: xabarlar, ota-onalar, tizim. */
const GROUPS: { id: 'messages' | 'parents' | 'system'; tabs: TabDef[] }[] = [
    {
        id: 'messages',
        tabs: [
            { id: 'send', icon: Send },
            { id: 'log', icon: ScrollText },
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

function NavButton({ tab, active, alert, onSelect, label }: { tab: TabDef; active: boolean; alert: boolean; onSelect: () => void; label: ReactNode }) {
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
            {alert && <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />}
        </button>
    );
}

/** Ota-onalarga Telegram xabari: yuqorida guruhlangan bo‘limlar, pastda tanlangan bo‘lim (Bosh administrator). */
export function ParentNotifyPage() {
    const { t } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();
    const requested = searchParams.get('tab') as TabId | null;
    const tab: TabId = requested && ALL_TABS.includes(requested) ? requested : 'send';
    const status = useApiQuery<BotStatus>('/parent-notify/status');
    const allSchools = useApiQuery<School[]>('/schools');
    const [nonce, setNonce] = useState(0);

    function select(next: TabId) {
        setSearchParams(next === 'send' ? {} : { tab: next }, { replace: true });
    }

    function refresh() {
        status.retry();
        setNonce((value) => value + 1);
    }

    const botAlert = Boolean(status.data && !status.data.configured);
    const content: Record<TabId, ReactNode> = {
        send: <BroadcastForm />,
        log: <ParentJournal />,
        feedback: <ParentFeedbackAdmin />,
        parents: <ParentChildrenAdmin initialLinkId={Number(searchParams.get('link')) || null} />,
        billing: <BillingSection />,
        schools: <SchoolsTab />,
        bot: <BotTab status={status} />,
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

            <nav aria-label={t('parentAdmin.title')} className="rounded-2xl border bg-card p-2">
                <div className="flex gap-2 overflow-x-auto md:flex-wrap md:overflow-visible">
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
                                    alert={item.id === 'bot' && botAlert}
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
