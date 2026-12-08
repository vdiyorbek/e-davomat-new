import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { BillingOverview } from './BillingOverview';
import { BillingParents } from './BillingParents';
import { PARENT_FILTERS } from './constants';
import { BillingPayments } from './BillingPayments';
import { BillingSchools } from './BillingSchools';

const VIEWS = ['overview', 'schools', 'parents', 'payments'] as const;
type View = (typeof VIEWS)[number];

/** «Obuna va to‘lov» bo‘limi: panel, maktab bo‘yicha, ota-ona bo‘yicha va to‘lovlar. Tanlov manzilda saqlanadi. */
export function BillingSection() {
    const { t } = useTranslation();
    const [params, setParams] = useSearchParams();
    const raw = params.get('view');
    const view: View = VIEWS.includes(raw as View) ? (raw as View) : 'overview';
    const filter = PARENT_FILTERS.includes(params.get('filter') as (typeof PARENT_FILTERS)[number]) ? (params.get('filter') as string) : 'ALL';
    const schoolId = /^\d{1,10}$/.test(params.get('school') ?? '') ? (params.get('school') as string) : '';

    function go(next: { view?: View; filter?: string; schoolId?: string }) {
        const search = new URLSearchParams(params);
        search.set('tab', 'billing');
        if (next.view) search.set('view', next.view);
        if (next.filter !== undefined) search.set('filter', next.filter);
        if (next.schoolId !== undefined) {
            if (next.schoolId) search.set('school', next.schoolId);
            else search.delete('school');
        }
        setParams(search, { replace: true });
    }

    return (
        <div className="space-y-4">
            <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={view}
                onValueChange={(next) => next && go({ view: next as View })}
                aria-label={t('parentAdmin.tabs.billing')}
            >
                {VIEWS.map((item) => (
                    <ToggleGroupItem key={item} value={item}>
                        {t(`parentAdmin.billingDash.views.${item}`)}
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            {view === 'overview' && <BillingOverview onOpenParents={(next) => go({ view: 'parents', filter: next })} onOpenPayments={() => go({ view: 'payments' })} />}
            {view === 'schools' && <BillingSchools onOpenParents={(id) => go({ view: 'parents', filter: 'ALL', schoolId: String(id) })} />}
            {view === 'parents' && <BillingParents filter={filter} schoolId={schoolId} onChange={(next) => go(next)} />}
            {view === 'payments' && <BillingPayments />}
        </div>
    );
}
