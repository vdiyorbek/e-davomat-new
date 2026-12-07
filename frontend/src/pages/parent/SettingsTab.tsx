import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bell, ChevronLeft, ChevronRight, CircleHelp, CreditCard, Info, Languages, MessageSquare, ScanFace, UsersRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { AddChildByPhoto } from '@/pages/parent/AddChildByPhoto';
import { QrCode } from '@/components/common/QrCode';
import { SelectField } from '@/components/common/SelectField';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { formatDate, formatDateTime } from '@/lib/date';
import { parentRequest, telegramApp } from '@/lib/parent-api';
import type { ParentMe } from '@/types/parent';

const LANGUAGES: { value: string; label: string }[] = [
    { value: 'uz', label: 'O‘zbekcha' },
    { value: 'uz-Cyrl', label: 'Ўзбекча' },
    { value: 'ru', label: 'Русский' },
    { value: 'en', label: 'English' },
    { value: 'kk', label: 'Қазақша' },
    { value: 'ky', label: 'Кыргызча' },
    { value: 'tg', label: 'Тоҷикӣ' },
];

const PREFS = ['arrival', 'leave', 'absent', 'excuse', 'news'] as const;
type Page = 'billing' | 'notifications' | 'language' | 'children' | 'feedback' | 'help' | 'about';
const PAGES: Page[] = ['billing', 'notifications', 'language', 'children', 'feedback', 'help', 'about'];

interface PaymentItem {
    id: number;
    plan: string;
    amount: number;
    status: 'PAID' | 'PENDING' | 'FAILED';
    createdAt: string;
    paidAt: string | null;
    periodStart: string | null;
    periodEnd: string | null;
}

const PAY_TONE: Record<string, StatusTone> = { PAID: 'success', PENDING: 'info', FAILED: 'danger' };
const money = (value: number) => value.toLocaleString('ru-RU').replace(/\u00a0/g, ' ');

function ClickPay({ billing, onActivated }: { billing: ParentMe['billing']; onActivated: () => Promise<void> }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [link, setLink] = useState<{ url: string; amount: number } | null>(null);
    const [checking, setChecking] = useState(false);

    function open(url: string) {
        const app = telegramApp();
        if (app?.openLink) app.openLink(url);
        else window.open(url, '_blank', 'noopener');
    }

    async function start(plan: 'MONTH' | 'YEAR') {
        setBusy(true);
        setError('');
        try {
            const result = await parentRequest<{ url: string; amount: number }>('/billing/click', { method: 'POST', body: { plan } });
            setLink(result);
            open(result.url); // Click ilovasi/sayti ochiladi; QR — boshqa telefon uchun.
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parent.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function check() {
        setChecking(true);
        try {
            await onActivated();
        } finally {
            setChecking(false);
        }
    }

    return (
        <div className="space-y-2">
            <div className="grid gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={() => void start('MONTH')}>
                    {t('parent.billing.month', { price: money(billing.monthPrice) })}
                </Button>
                <Button type="button" disabled={busy} onClick={() => void start('YEAR')}>
                    {t('parent.billing.year', { price: money(billing.yearPrice) })}
                </Button>
            </div>
            {link && (
                <div role="status" className="space-y-3 rounded-xl border bg-muted/40 p-3 text-center">
                    <p className="text-sm font-semibold tabular-nums">{t('parent.billing.clickAmount', { amount: money(link.amount) })}</p>
                    <QrCode value={link.url} label={t('parent.billing.clickScan')} />
                    <p className="text-xs leading-5 text-muted-foreground">{t('parent.billing.clickScan')}</p>
                    <div className="grid gap-2">
                        <Button type="button" onClick={() => open(link.url)}>
                            {t('parent.billing.clickOpen')}
                        </Button>
                        <Button type="button" variant="secondary" disabled={checking} onClick={() => void check()}>
                            {t('parent.billing.clickCheck')}
                        </Button>
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground">{t('parent.billing.clickAfter')}</p>
                </div>
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    );
}

/** «Obuna va to‘lov»: holat, Click orqali to‘lash va to‘lovlar tarixi. */
function BillingPage({ me, onChange }: { me: ParentMe; onChange: (next: ParentMe) => void }) {
    const { t } = useTranslation();
    const billing = me.billing;
    const [items, setItems] = useState<PaymentItem[] | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        let active = true;
        parentRequest<PaymentItem[]>('/billing/payments')
            .then((result) => active && setItems(result))
            .catch(() => active && setItems([]));
        return () => {
            active = false;
        };
    }, [version, billing.active, billing.until]);

    const refresh = useCallback(async () => {
        onChange(await parentRequest<ParentMe>('/me'));
        setVersion((value) => value + 1);
    }, [onChange]);

    return (
        <div className="space-y-4">
            <Card className="gap-3 p-4">
                {billing.active ? (
                    <>
                        <p className="text-sm font-semibold text-success">{t('parent.menu.billingActive', { until: billing.until ? formatDate(billing.until) : '' })}</p>
                        <p className="text-xs text-muted-foreground">{t('parent.billingPage.extend')}</p>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-muted-foreground">{t('parent.billing.free', { used: billing.used, limit: billing.limit })}</p>
                        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                            <div className="h-full rounded-full bg-brand-gradient" style={{ width: `${billing.limit > 0 ? Math.min(100, (billing.used / billing.limit) * 100) : 100}%` }} />
                        </div>
                    </>
                )}
                {billing.enabled && billing.click ? <ClickPay billing={billing} onActivated={refresh} /> : <p className="text-xs text-muted-foreground">{t('parentAdmin.billing.offHint')}</p>}
            </Card>

            <section aria-label={t('parent.billingPage.history')} className="space-y-2">
                <h3 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('parent.billingPage.history')}</h3>
                {items === null && <div className="h-16 animate-pulse rounded-2xl bg-muted/50" />}
                {items?.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('parent.billingPage.noPayments')}</p>}
                {items?.map((item) => (
                    <Card key={item.id} className="gap-1 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold">
                                {t(`parent.billingPage.plan.${item.plan}`, { defaultValue: item.plan })}
                                {item.plan !== 'GRANT' && <span className="ml-2 tabular-nums">{money(item.amount)}</span>}
                            </p>
                            <StatusBadge tone={PAY_TONE[item.status] ?? 'neutral'}>{t(`parent.billingPage.status.${item.status}`)}</StatusBadge>
                        </div>
                        <p className="text-xs tabular-nums text-muted-foreground">{formatDateTime(item.paidAt ?? item.createdAt)}</p>
                        {item.status === 'PAID' && item.periodEnd && <p className="text-xs text-muted-foreground">{t('parent.billingPage.until', { until: formatDate(item.periodEnd) })}</p>}
                        {item.status === 'PENDING' && <p className="text-[11px] text-muted-foreground">{t('parent.billingPage.pendingHint')}</p>}
                    </Card>
                ))}
            </section>
        </div>
    );
}

function NotificationsPage({ me, save }: { me: ParentMe; save: (body: Record<string, unknown>) => Promise<void> }) {
    const { t } = useTranslation();
    return (
        <Card className="gap-1 p-4">
            {PREFS.map((pref) => (
                <Label key={pref} className="flex cursor-pointer items-center justify-between gap-3 py-2.5 text-sm font-normal">
                    <span className="min-w-0">
                        <span className="block">{t(`parent.prefs.${pref}`)}</span>
                        <span className="block text-xs text-muted-foreground">{t(`parent.prefsHint.${pref}`)}</span>
                    </span>
                    <Switch checked={me.preferences[pref]} onCheckedChange={(checked) => void save({ [pref]: checked })} />
                </Label>
            ))}
        </Card>
    );
}

function ChildrenPage({ me, onChange, startAdding = false }: { me: ParentMe; onChange: (next: ParentMe) => void; startAdding?: boolean }) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const [busy, setBusy] = useState<number | null>(null);
    const [error, setError] = useState('');
    const [adding, setAdding] = useState(startAdding);

    async function act(personId: number) {
        setBusy(personId);
        setError('');
        try {
            await parentRequest(`/children/${personId}/remove`, { method: 'POST' });
            onChange(await parentRequest<ParentMe>('/me'));
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parent.failed'));
        } finally {
            setBusy(null);
        }
    }

    async function remove(child: ParentMe['children'][number]) {
        const ok = await confirm({
            title: t('parent.menu.removeTitle', { name: `${child.lastName} ${child.firstName}` }),
            description: t('parent.menu.removeText'),
            confirmLabel: t('parent.menu.remove'),
        });
        if (ok) await act(child.personId);
    }

    return (
        <div className="space-y-4">
            {dialog}
            <div className="space-y-2">
                {me.children.map((child) => (
                    <Card key={child.personId} className="flex-row items-center justify-between gap-3 p-3.5">
                        <div className="min-w-0">
                            <p className="text-sm font-semibold">
                                {child.lastName} {child.firstName}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                {child.schoolName}
                                {child.className ? ` · ${child.className}` : ''}
                            </p>
                        </div>
                        <Button type="button" size="sm" variant="outline" disabled={busy === child.personId} onClick={() => void remove(child)}>
                            {t('parent.menu.remove')}
                        </Button>
                    </Card>
                ))}
                {me.children.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('parent.menu.noChildren')}</p>}
            </div>
            {me.faceLink &&
                (adding ? (
                    <AddChildByPhoto
                        onCancel={() => setAdding(false)}
                        onDone={(next) => {
                            setAdding(false);
                            onChange(next);
                        }}
                    />
                ) : (
                    <Button type="button" variant="outline" className="w-full" onClick={() => setAdding(true)}>
                        <ScanFace aria-hidden="true" />
                        {t('parent.addChild.button')}
                    </Button>
                ))}
            <p className="px-1 text-[11px] leading-4 text-muted-foreground">{t('parent.menu.removeHint')}</p>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-sm [overflow-wrap:anywhere] select-all">{value}</dd>
        </div>
    );
}

interface FeedbackItem {
    id: number;
    kind: string;
    message: string;
    status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED' | 'REJECTED';
    reply: string | null;
    repliedAt: string | null;
    createdAt: string;
    unseen: boolean;
}

const FEEDBACK_KINDS = ['SUGGESTION', 'BUG', 'QUESTION', 'THANKS', 'OTHER'] as const;
const FEEDBACK_TONE: Record<string, StatusTone> = { NEW: 'info', IN_PROGRESS: 'warning', RESOLVED: 'success', REJECTED: 'neutral' };

/** Takliflar va murojaatlar: yozish va o‘z murojaatlari (administrator javobi bilan). Faqat bosh administratorga boradi. */
function FeedbackPage({ onSeen }: { onSeen: () => void }) {
    const { t } = useTranslation();
    const [items, setItems] = useState<FeedbackItem[] | null>(null);
    const [version, setVersion] = useState(0);
    const [kind, setKind] = useState<string>('SUGGESTION');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sent, setSent] = useState(false);
    const seen = useRef(onSeen);
    useEffect(() => {
        seen.current = onSeen;
    });

    useEffect(() => {
        let active = true;
        parentRequest<FeedbackItem[]>('/feedback')
            .then((result) => {
                if (!active) return;
                setItems(result);
                // Ochilgach javoblar «ko‘rildi» bo‘ladi — menyudagi belgi yangilanadi.
                if (result.some((item) => item.unseen)) seen.current();
            })
            .catch(() => active && setItems([]));
        return () => {
            active = false;
        };
    }, [version]);

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setError('');
        setSent(false);
        if (message.trim().length < 5) return setError(t('parent.feedback.tooShort'));
        setBusy(true);
        try {
            await parentRequest('/feedback', { method: 'POST', body: { kind, message: message.trim() } });
            setMessage('');
            setSent(true);
            setVersion((value) => value + 1);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parent.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="space-y-4">
            <Card className="p-4">
                <form onSubmit={(event) => void submit(event)} className="space-y-3">
                    <p className="text-xs leading-5 text-muted-foreground">{t('parent.feedback.hint')}</p>
                    <div className="space-y-1.5">
                        <Label htmlFor="feedback-kind">{t('parent.feedback.kind')}</Label>
                        <SelectField id="feedback-kind" value={kind} onValueChange={setKind} options={FEEDBACK_KINDS.map((key) => ({ value: key, label: t(`parent.feedback.kinds.${key}`) }))} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="feedback-message">{t('parent.feedback.message')}</Label>
                        <Textarea id="feedback-message" value={message} maxLength={1000} onChange={(event) => setMessage(event.target.value)} placeholder={t('parent.feedback.placeholder')} />
                        <p className="text-right text-[11px] tabular-nums text-muted-foreground">{message.length} / 1000</p>
                    </div>
                    {error && (
                        <p role="alert" className="text-xs text-destructive">
                            {error}
                        </p>
                    )}
                    {sent && (
                        <p role="status" className="text-xs text-success">
                            {t('parent.feedback.sent')}
                        </p>
                    )}
                    <Button type="submit" disabled={busy} className="w-full">
                        {busy ? t('parent.excuses.sending') : t('parent.feedback.submit')}
                    </Button>
                </form>
            </Card>

            <section aria-label={t('parent.feedback.mine')} className="space-y-2">
                <h3 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('parent.feedback.mine')}</h3>
                {items === null && <div className="h-16 animate-pulse rounded-2xl bg-muted/50" />}
                {items?.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('parent.feedback.empty')}</p>}
                {items?.map((item) => (
                    <Card key={item.id} className="gap-2 p-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge tone="neutral">{t(`parent.feedback.kinds.${item.kind}`, { defaultValue: item.kind })}</StatusBadge>
                            <StatusBadge tone={FEEDBACK_TONE[item.status] ?? 'neutral'}>{t(`parent.feedback.statuses.${item.status}`)}</StatusBadge>
                            <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{formatDateTime(item.createdAt)}</span>
                        </div>
                        <p className="whitespace-pre-line text-sm [overflow-wrap:anywhere]">{item.message}</p>
                        {item.reply && (
                            <div className="rounded-xl bg-success/10 px-3 py-2">
                                <p className="text-[11px] font-semibold text-success">
                                    {t('parent.feedback.reply')}
                                    {item.repliedAt && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{formatDateTime(item.repliedAt)}</span>}
                                </p>
                                <p className="mt-0.5 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{item.reply}</p>
                            </div>
                        )}
                    </Card>
                ))}
            </section>
        </div>
    );
}

function HelpPage({ me }: { me: ParentMe }) {
    const { t } = useTranslation();
    return (
        <Card className="gap-2 p-4">
            <dl className="divide-y">
                <Row label={t('parent.help.contact')} value={me.about.support || t('parent.help.none')} />
                <Row label={t('parent.help.terms')} value={t('parent.help.termsText')} />
            </dl>
        </Card>
    );
}

function AboutPage({ me }: { me: ParentMe }) {
    const { t } = useTranslation();
    const about = me.about;
    const fields: [string, string, boolean][] = [
        ['company', about.company, false],
        ['inn', about.inn, false],
        ['address', about.address, false],
        ['phone', about.phone, false],
        ['email', about.email, false],
        ['site', about.site, false],
    ];
    const shown = fields.filter(([, value]) => value);
    return (
        <div className="space-y-4">
            <Card className="gap-2 p-4">
                <p className="font-heading text-base font-bold">E-davomat</p>
                <p className="text-sm leading-6 text-muted-foreground">{about.text || t('parent.about.defaultText')}</p>
            </Card>
            {shown.length > 0 && (
                <Card className="p-4">
                    <dl className="divide-y">
                        {shown.map(([key, value]) => (
                            <Row key={key} label={t(`parent.about.${key}`)} value={value} />
                        ))}
                    </dl>
                </Card>
            )}
            {about.company && <p className="px-1 text-center text-[11px] text-muted-foreground">© {new Date().getFullYear()} {about.company}</p>}
        </div>
    );
}

/** Sozlamalar: ro‘yxat (menyu) va ichki sahifalar. Telegram «Orqaga» tugmasi ichki sahifadan chiqaradi. */
export function SettingsTab({ me, onChange, startAdding = false }: { me: ParentMe; onChange: (next: ParentMe) => void; startAdding?: boolean }) {
    const { t } = useTranslation();
    const [page, setPage] = useState<Page | null>(() => {
        if (startAdding) return 'children';
        const raw = new URLSearchParams(window.location.search).get('page');
        return PAGES.includes(raw as Page) ? (raw as Page) : null;
    });
    const [error, setError] = useState('');

    useEffect(() => {
        const back = telegramApp()?.BackButton;
        if (!back || page === null) return;
        const handler = () => setPage(null);
        back.show();
        back.onClick(handler);
        return () => {
            back.offClick(handler);
            back.hide();
        };
    }, [page]);

    async function save(body: Record<string, unknown>) {
        setError('');
        try {
            onChange(await parentRequest<ParentMe>('/me', { method: 'PATCH', body }));
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parent.failed'));
        }
    }

    const enabledCount = PREFS.filter((pref) => me.preferences[pref]).length;
    const languageLabel = LANGUAGES.find((item) => item.value === me.language)?.label ?? me.language;
    const billingHint = me.billing.active
        ? t('parent.menu.billingActive', { until: me.billing.until ? formatDate(me.billing.until) : '' })
        : t('parent.billing.free', { used: me.billing.used, limit: me.billing.limit });
    const items: { key: Page; icon: typeof Bell; hint: string; show: boolean }[] = [
        { key: 'billing', icon: CreditCard, hint: billingHint, show: me.billing.enabled },
        { key: 'notifications', icon: Bell, hint: t('parent.menu.notifCount', { count: enabledCount, total: PREFS.length }), show: true },
        { key: 'language', icon: Languages, hint: languageLabel, show: true },
        { key: 'children', icon: UsersRound, hint: t('parent.menu.childrenCount', { count: me.children.length }), show: true },
        { key: 'feedback', icon: MessageSquare, hint: me.feedbackUnseen > 0 ? t('parent.feedback.newReplies', { count: me.feedbackUnseen }) : t('parent.feedback.menuHint'), show: true },
        { key: 'help', icon: CircleHelp, hint: me.about.support, show: true },
        { key: 'about', icon: Info, hint: me.about.company, show: true },
    ];

    if (page === null) {
        return (
            <nav aria-label={t('parent.tabs.settings')} className="space-y-2">
                {items
                    .filter((item) => item.show)
                    .map(({ key, icon: Icon, hint }) => (
                        <Button
                            key={key}
                            type="button"
                            variant="bare"
                            size="auto"
                            onClick={() => setPage(key)}
                            className="flex w-full items-center gap-3 rounded-2xl border bg-card p-3.5 text-left transition-colors hover:bg-muted/40"
                        >
                            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary" aria-hidden="true">
                                <Icon className="size-5" />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold">{t(`parent.menu.${key}`)}</span>
                                {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
                            </span>
                            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                        </Button>
                    ))}
            </nav>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t('parent.menu.back')} onClick={() => setPage(null)}>
                    <ChevronLeft aria-hidden="true" />
                </Button>
                <h2 className="font-heading text-lg font-bold">{t(`parent.menu.${page}`)}</h2>
            </div>
            {page === 'billing' && <BillingPage me={me} onChange={onChange} />}
            {page === 'notifications' && <NotificationsPage me={me} save={save} />}
            {page === 'language' && (
                <Card className="gap-3 p-4">
                    <SelectField value={me.language} onValueChange={(value) => void save({ language: value })} options={LANGUAGES} aria-label={t('parent.language')} />
                </Card>
            )}
            {page === 'children' && <ChildrenPage me={me} onChange={onChange} startAdding={startAdding} />}
            {page === 'feedback' && <FeedbackPage onSeen={() => void parentRequest<ParentMe>('/me').then(onChange).catch(() => undefined)} />}
            {page === 'help' && <HelpPage me={me} />}
            {page === 'about' && <AboutPage me={me} />}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    );
}
