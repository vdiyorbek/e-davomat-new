import { useState } from 'react';
import type { FormEvent } from 'react';
import { CreditCard } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { ErrorState, LoadingState } from '@/components/common/states';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedPut } from '@/lib/auth-session';
import { formatNumber } from '@/lib/date';

interface BillingView {
    enabled: boolean;
    effective: boolean;
    about: { company: string; inn: string; address: string; phone: string; email: string; site: string; text: string };
    click: { set: boolean; serviceId: string; merchantId: string; merchantUserId: string; hint: string | null };
    monthPrice: number;
    yearPrice: number;
    freeLimit: number;
    supportContact: string;
    stats: { subscribers: number; parents: number; paymentsMonth: number; revenueMonth: number; revenueTotal: number };
    recent: { id: number; plan: string; amount: number; status: string; paidAt: string | null; createdAt: string; periodEnd: string | null }[];
}

function Form({ view, onSaved }: { view: BillingView; onSaved: () => void }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [monthPrice, setMonthPrice] = useState(String(view.monthPrice));
    const [yearPrice, setYearPrice] = useState(String(view.yearPrice));
    const [freeLimit, setFreeLimit] = useState(String(view.freeLimit));
    const [contact, setContact] = useState(view.supportContact);
    const [clickService, setClickService] = useState(view.click.serviceId);
    const [clickMerchant, setClickMerchant] = useState(view.click.merchantId);
    const [clickUser, setClickUser] = useState(view.click.merchantUserId);
    const [clickSecret, setClickSecret] = useState('');
    const [about, setAbout] = useState(view.about);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);

    async function save(patch: { enabled?: boolean; click?: { clear: true } } = {}) {
        setBusy(true);
        setError('');
        setSaved(false);
        try {
            await authorizedPut('/parent-notify/billing', {
                monthPrice: Number(monthPrice),
                yearPrice: Number(yearPrice),
                freeLimit: Number(freeLimit),
                supportContact: contact,
                about,
                click: patch.click ?? {
                    serviceId: clickService.trim(),
                    merchantId: clickMerchant.trim(),
                    merchantUserId: clickUser.trim(),
                    ...(clickSecret.trim() ? { secretKey: clickSecret.trim() } : {}),
                },
                ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
            });
            setClickSecret('');
            setSaved(true);
            onSaved();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        void save();
    }

    async function toggle(next: boolean) {
        if (next) {
            const ok = await confirm({
                title: t('parentAdmin.billing.enableTitle'),
                description: t('parentAdmin.billing.enableText', { limit: freeLimit, month: formatNumber(Number(monthPrice)), year: formatNumber(Number(yearPrice)) }),
                confirmLabel: t('parentAdmin.billing.enable'),
            });
            if (!ok) return;
        }
        await save({ enabled: next });
    }

    return (
        <form onSubmit={submit} className="space-y-4">
            {dialog}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 p-3">
                <div className="min-w-0">
                    <p className="text-sm font-semibold">{t('parentAdmin.billing.enabled')}</p>
                    <p className="text-xs leading-5 text-muted-foreground">{view.enabled ? t('parentAdmin.billing.onHint') : t('parentAdmin.billing.offHint')}</p>
                </div>
                <Switch checked={view.enabled} disabled={busy} onCheckedChange={(next) => void toggle(next)} aria-label={t('parentAdmin.billing.enabled')} />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t('parentAdmin.billing.monthPrice')} htmlFor="bill-month">
                    <Input id="bill-month" inputMode="numeric" value={monthPrice} onChange={(event) => setMonthPrice(event.target.value.replace(/\D/g, ''))} />
                </Field>
                <Field label={t('parentAdmin.billing.yearPrice')} htmlFor="bill-year">
                    <Input id="bill-year" inputMode="numeric" value={yearPrice} onChange={(event) => setYearPrice(event.target.value.replace(/\D/g, ''))} />
                </Field>
                <Field label={t('parentAdmin.billing.freeLimit')} htmlFor="bill-limit" hint={t('parentAdmin.billing.freeLimitHint')}>
                    <Input id="bill-limit" inputMode="numeric" value={freeLimit} onChange={(event) => setFreeLimit(event.target.value.replace(/\D/g, ''))} />
                </Field>
            </div>

            <Field label={t('parentAdmin.billing.contact')} htmlFor="bill-contact" hint={t('parentAdmin.billing.contactHint')}>
                <Input id="bill-contact" value={contact} maxLength={200} onChange={(event) => setContact(event.target.value)} placeholder="@support · +998 90 123 45 67" />
            </Field>

            <fieldset className="space-y-3 rounded-xl border p-3">
                <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
                    Click
                    <StatusBadge tone={view.click.set ? 'success' : 'neutral'}>{view.click.set ? t('parentAdmin.billing.click.set') : t('parentAdmin.billing.click.notSet')}</StatusBadge>
                </legend>
                <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.billing.click.hint')}</p>
                <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="service_id" htmlFor="click-service">
                        <Input id="click-service" inputMode="numeric" value={clickService} onChange={(event) => setClickService(event.target.value.replace(/\D/g, ''))} />
                    </Field>
                    <Field label="merchant_id" htmlFor="click-merchant">
                        <Input id="click-merchant" inputMode="numeric" value={clickMerchant} onChange={(event) => setClickMerchant(event.target.value.replace(/\D/g, ''))} />
                    </Field>
                    <Field label="merchant_user_id" htmlFor="click-user">
                        <Input id="click-user" inputMode="numeric" value={clickUser} onChange={(event) => setClickUser(event.target.value.replace(/\D/g, ''))} />
                    </Field>
                </div>
                <Field label="secret_key" htmlFor="click-secret" hint={view.click.set ? t('parentAdmin.billing.click.secretSet', { hint: view.click.hint ?? '' }) : t('parentAdmin.billing.click.secretHint')}>
                    <Input id="click-secret" type="password" autoComplete="off" value={clickSecret} onChange={(event) => setClickSecret(event.target.value)} placeholder={view.click.set ? '••••••••' : ''} />
                </Field>
                <dl className="grid gap-2 rounded-lg bg-muted/40 p-2.5 text-xs">
                    <div>
                        <dt className="text-muted-foreground">{t('parentAdmin.billing.click.prepareUrl')}</dt>
                        <dd className="select-all font-mono [overflow-wrap:anywhere]">{`${window.location.origin}/api/billing/click/prepare`}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">{t('parentAdmin.billing.click.completeUrl')}</dt>
                        <dd className="select-all font-mono [overflow-wrap:anywhere]">{`${window.location.origin}/api/billing/click/complete`}</dd>
                    </div>
                </dl>
                {view.click.set && (
                    <div className="flex justify-end">
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void save({ click: { clear: true }, enabled: false })}>
                            {t('parentAdmin.billing.click.remove')}
                        </Button>
                    </div>
                )}
            </fieldset>

            <fieldset className="space-y-3 rounded-xl border p-3">
                <legend className="px-1 text-sm font-semibold">{t('parentAdmin.billing.about.title')}</legend>
                <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.billing.about.hint')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                    {(['company', 'inn', 'address', 'phone', 'email', 'site'] as const).map((key) => (
                        <Field key={key} label={t(`parentAdmin.billing.about.${key}`)} htmlFor={`about-${key}`}>
                            <Input id={`about-${key}`} value={about[key]} maxLength={key === 'inn' ? 20 : 300} onChange={(event) => setAbout({ ...about, [key]: event.target.value })} />
                        </Field>
                    ))}
                </div>
                <Field label={t('parentAdmin.billing.about.text')} htmlFor="about-text" hint={t('parentAdmin.billing.about.textHint')}>
                    <Input id="about-text" value={about.text} maxLength={600} onChange={(event) => setAbout({ ...about, text: event.target.value })} />
                </Field>
            </fieldset>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {saved && <p role="status" className="text-sm font-medium text-success">{t('parentAdmin.billing.saved')}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="submit" disabled={busy}>
                    {t('parentAdmin.save')}
                </Button>
            </div>
        </form>
    );
}

/** Bosh administrator: ota-onalar obunasi — narx, bepul limit, Click (Telegram to‘lovi) tokeni. To‘lovlar ro‘yxati «Ota-onalar bilan aloqa → To‘lov → To‘lovlar» da. */
export function BillingConfigCard() {
    const { t } = useTranslation();
    const billing = useApiQuery<BillingView>('/parent-notify/billing');
    const view = billing.data;

    return (
        <Card className="gap-4 p-4 sm:p-5">
            <div>
                <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                    <CreditCard aria-hidden="true" className="size-4 text-primary" />
                    {t('parentAdmin.billing.title')}
                    {view && (
                        <StatusBadge tone={view.effective ? 'success' : 'neutral'}>
                            {view.effective ? t('parentAdmin.billing.statusOn') : t('parentAdmin.billing.statusOff')}
                        </StatusBadge>
                    )}
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.billing.description')}</p>
            </div>
            {billing.loading && !view ? (
                <LoadingState rows={3} />
            ) : billing.error && !view ? (
                <ErrorState message={billing.error} onRetry={billing.retry} />
            ) : view ? (
                <Form key={`${view.monthPrice}:${view.yearPrice}:${view.freeLimit}:${view.supportContact}:${view.enabled}:${view.click.hint}:${view.click.serviceId}:${view.about.company}:${view.about.text}`} view={view} onSaved={billing.retry} />
            ) : null}
        </Card>
    );
}
