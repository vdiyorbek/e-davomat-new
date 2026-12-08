import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, FileText, Film, FlaskConical, Image as ImageIcon, Loader2, Megaphone, Paperclip, Send, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { SelectField } from '@/components/common/SelectField';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedPost } from '@/lib/auth-session';
import { academicYearFor, formatDateTime, formatNumber, todayInTashkent } from '@/lib/date';
import { schoolScopeOptions } from '@/lib/school-scope';
import type { School } from '@/types/school';

import { BroadcastSchedule } from './BroadcastSchedule';
import { BroadcastScheduled } from './BroadcastScheduled';
import { BroadcastTemplates } from './BroadcastTemplates';
import type { BroadcastTemplate } from './BroadcastTemplates';
import {
    BROADCAST_LANGUAGES,
    BROADCAST_TYPES,
    BUTTON_KINDS,
    buildButton,
    cleanTexts,
    contentPayload,
    contentSignature,
    isBroadcastType,
    isHttpsUrl,
    normalizeTexts,
    splitButton,
} from './broadcastContent';
import type { BroadcastContent, BroadcastType, ButtonKind, Texts } from './broadcastContent';
import { defaultSchedule, effectiveSchedule, SCHEDULE_MIN_LEAD_MINUTES, scheduleProblem, sendAtIso } from './broadcastSchedule';
import type { ScheduleMode } from './broadcastSchedule';
import { useScheduledBroadcasts } from './useScheduledBroadcasts';

const SCOPES = ['ALL', 'REGION', 'DISTRICT', 'SCHOOL', 'CLASS'] as const;
const MAX_BUTTON_LABEL = 40;

const MAX_TITLE = 120;
const MAX_BODY = 3000;

const ATTACH_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,application/pdf,.jpg,.jpeg,.png,.webp,.mp4,.pdf';
const MAX_ATTACH_MB = 50;

/** Fayl turi bo‘yicha (server baytlarni baribir qayta tekshiradi) va hajm chegarasi, MB. */
function attachmentInfo(file: File): { kind: 'photo' | 'video' | 'document'; maxMb: number } | null {
    const name = file.name.toLowerCase();
    if (/\.(jpe?g|png|webp)$/.test(name)) return { kind: 'photo', maxMb: 10 };
    if (name.endsWith('.mp4')) return { kind: 'video', maxMb: MAX_ATTACH_MB };
    if (name.endsWith('.pdf')) return { kind: 'document', maxMb: 20 };
    return null;
}

const KIND_ICON = { photo: ImageIcon, video: Film, document: FileText } as const;

type Scope = (typeof SCOPES)[number];

interface Audience {
    scope: Scope;
    regionId?: number;
    districtId?: number;
    schoolId?: number;
    classId?: number;
}

interface Preview {
    schools: number;
    children: number;
    phones: number;
    reachable: number;
}

/** `GET /parent-notify/broadcasts/test-target`: sinov kimga ketishi (administratorning ulangan Telegrami). */
interface TelegramLink {
    linked: boolean;
    username: string | null;
    botConfigured: boolean;
}

interface TestOutcome {
    /** Sinov yuborilgan paytdagi mazmun barmog‘i: o‘zgarsa, natija eskirgan hisoblanadi. */
    signature: string;
    fallback: boolean;
}

function ClassSelect({ schoolId, value, onChange }: { schoolId: string; value: string; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    const params = new URLSearchParams({ schoolId, academicYear: academicYearFor(todayInTashkent()) });
    const classes = useApiQuery<{ id: number; name: string }[]>(`/classes?${params.toString()}`);
    return (
        <Field label={t('common.class')}>
            <SelectField
                value={value}
                onValueChange={onChange}
                placeholder={t('parentAdmin.broadcast.pick')}
                options={(classes.data ?? []).map((item) => ({ value: String(item.id), label: item.name }))}
                disabled={classes.loading || Boolean(classes.error)}
                aria-label={t('common.class')}
            />
        </Field>
    );
}

/** Bosh administrator: ota-onalarga Telegram orqali e’lon va boshqa xabarlar. */
export function BroadcastForm() {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const schools = useApiQuery<School[]>('/schools');

    const [type, setType] = useState<BroadcastType>('ANNOUNCEMENT');
    const [scope, setScope] = useState<Scope>('ALL');
    const [regionId, setRegionId] = useState('');
    const [districtId, setDistrictId] = useState('');
    const [schoolId, setSchoolId] = useState('');
    const [classId, setClassId] = useState('');
    const [language, setLanguage] = useState<string>('uz');
    const [texts, setTexts] = useState<Texts>({});
    const [preview, setPreview] = useState<Preview | null>(null);
    const [previewError, setPreviewError] = useState('');
    const [buttonKind, setButtonKind] = useState<ButtonKind>('NONE');
    const [buttonUrl, setButtonUrl] = useState('');
    const [buttonLabels, setButtonLabels] = useState<Record<string, string>>({});
    const [protect, setProtect] = useState(true);
    const [file, setFile] = useState<File | null>(null);
    const [fileError, setFileError] = useState('');
    const fileInput = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('now');
    const [scheduleDate, setScheduleDate] = useState('');
    const [scheduleTime, setScheduleTime] = useState('');
    const [testing, setTesting] = useState(false);
    const [testError, setTestError] = useState('');
    const [testOutcome, setTestOutcome] = useState<TestOutcome | null>(null);
    const link = useApiQuery<TelegramLink>('/parent-notify/broadcasts/test-target');
    const scheduled = useScheduledBroadcasts();

    const options = useMemo(() => schoolScopeOptions(schools.data, regionId, districtId), [schools.data, regionId, districtId]);

    const audience = useMemo<Audience | null>(() => {
        if (scope === 'ALL') return { scope };
        if (scope === 'REGION') return regionId ? { scope, regionId: Number(regionId) } : null;
        if (scope === 'DISTRICT') return districtId ? { scope, districtId: Number(districtId) } : null;
        if (scope === 'SCHOOL') return schoolId ? { scope, schoolId: Number(schoolId) } : null;
        return classId ? { scope, classId: Number(classId) } : null;
    }, [scope, regionId, districtId, schoolId, classId]);

    // Qabul qiluvchilar soni: guruh tanlanganda avtomatik hisoblanadi.
    useEffect(() => {
        if (!audience) return;
        let cancelled = false;
        void authorizedPost<Preview>('/parent-notify/broadcasts/preview', { audience })
            .then((result) => {
                if (cancelled) return;
                setPreview(result);
                setPreviewError('');
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setPreview(null);
                setPreviewError(err instanceof Error ? err.message : t('parentAdmin.failed'));
            });
        return () => {
            cancelled = true;
        };
    }, [audience, t]);

    function changeScope(next: string) {
        setScope(next as Scope);
        setPreview(null);
        setPreviewError('');
    }

    function setField(field: 'title' | 'body', value: string) {
        setTexts((current) => ({ ...current, [language]: { title: current[language]?.title ?? '', body: current[language]?.body ?? '', [field]: value } }));
    }

    const attachment = file ? attachmentInfo(file) : null;
    const previewUrl = useMemo(() => (file && attachment?.kind === 'photo' ? URL.createObjectURL(file) : ''), [file, attachment?.kind]);
    useEffect(() => () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
    }, [previewUrl]);

    function pickFile(next: File | undefined) {
        setFileError('');
        if (!next) return;
        const info = attachmentInfo(next);
        if (!info) return setFileError(t('parentAdmin.broadcast.attachType'));
        if (next.size > info.maxMb * 1024 * 1024) return setFileError(t('parentAdmin.broadcast.attachSize', { max: info.maxMb }));
        setFile(next);
    }

    function clearFile() {
        setFile(null);
        setFileError('');
        if (fileInput.current) fileInput.current.value = '';
    }

    const uzBody = texts.uz?.body?.trim() ?? '';
    const current = texts[language] ?? { title: '', body: '' };
    const urlValid = isHttpsUrl(buttonUrl.trim());
    const buttonValid = buttonKind === 'NONE' || (Boolean(buttonLabels.uz?.trim()) && (buttonKind === 'CABINET' || urlValid));
    const hasDraft = buttonKind !== 'NONE' || Object.values(texts).some((value) => value.body.trim() || value.title.trim());

    // Yuboriladigan mazmun (faqat to‘g‘ri bo‘lsa): yuborish, sinov va shablonga saqlash uchun bir xil.
    const content = useMemo<BroadcastContent | null>(
        () =>
            uzBody.length >= 3 && buttonValid
                ? { type, texts: cleanTexts(texts), button: buildButton(buttonKind, buttonUrl, buttonLabels), protectContent: protect }
                : null,
        [uzBody, buttonValid, type, texts, buttonKind, buttonUrl, buttonLabels, protect],
    );
    const signature = useMemo(() => (content ? contentSignature(content, file) : ''), [content, file]);

    const later = scheduleMode === 'later';
    const scheduleInvalid = later && scheduleProblem(scheduleDate, scheduleTime) !== null;
    const ready = Boolean(audience) && content !== null && !busy && !testing && (preview?.reachable ?? 0) > 0 && !scheduleInvalid;

    // Sinov: faqat bosh administratorning o‘z ulangan Telegrami. Ulanmagan yoki bot sozlanmagan bo‘lsa — sababi ko‘rsatiladi.
    const botMissing = link.data?.botConfigured === false;
    const notLinked = link.data !== null && !link.data.linked;
    const testBlocked = botMissing || notLinked;
    const tested = testOutcome !== null && testOutcome.signature === signature ? testOutcome : null;
    const languageName = BROADCAST_LANGUAGES.find((item) => item.code === language)?.label ?? language;

    function changeScheduleMode(next: ScheduleMode) {
        setScheduleMode(next);
        // Birinchi marta yoki eskirgan (o‘tib ketgan) vaqt bo‘lsa — hozirdan bir soat keyingi vaqt qo‘yiladi.
        if (next === 'later' && scheduleProblem(scheduleDate, scheduleTime) !== null) {
            const initial = defaultSchedule();
            setScheduleDate(initial.date);
            setScheduleTime(initial.time);
        }
    }

    async function applyTemplate(template: BroadcastTemplate): Promise<boolean> {
        if (hasDraft) {
            const ok = await confirm({
                title: t('parentAdmin.broadcast.templates.replaceTitle'),
                description: t('parentAdmin.broadcast.templates.replaceText', { name: template.name }),
                confirmLabel: t('parentAdmin.broadcast.templates.apply'),
            });
            if (!ok) return false;
        }
        const button = splitButton(template.button);
        setType(isBroadcastType(template.type) ? template.type : 'ANNOUNCEMENT');
        setTexts(normalizeTexts(template.texts));
        setLanguage('uz');
        setButtonKind(button.kind);
        setButtonUrl(button.url);
        setButtonLabels(button.labels);
        setProtect(template.protectContent);
        setError('');
        setSuccess('');
        setTestError('');
        return true;
    }

    async function sendTest() {
        if (!content) return;
        setTesting(true);
        setTestError('');
        try {
            const result = await authorizedPost<{ ok: boolean; fallback: boolean }>(
                '/parent-notify/broadcasts/test',
                contentPayload(content, { language }, file),
                file ? 180_000 : undefined,
            );
            setTestOutcome({ signature, fallback: result.fallback });
        } catch (err: unknown) {
            setTestOutcome(null);
            setTestError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setTesting(false);
        }
    }

    async function send() {
        if (!audience || !preview || !content) return;
        const typeLabel = t(`parentAdmin.broadcast.types.${type}`);
        let sendAt: string | undefined;
        let when = '';
        if (later) {
            // Vaqt tanlangandan beri o‘tib ketgan bo‘lishi mumkin — yuborishdan oldin yana tekshiriladi.
            if (scheduleProblem(scheduleDate, scheduleTime) !== null) {
                setError(t('parentAdmin.broadcast.schedule.past', { minutes: SCHEDULE_MIN_LEAD_MINUTES }));
                return;
            }
            sendAt = sendAtIso(scheduleDate, scheduleTime);
            const effective = effectiveSchedule(scheduleDate, scheduleTime, type === 'URGENT');
            when = formatDateTime(sendAtIso(effective.date, effective.time));
        }
        const untested = link.data?.linked === true && tested === null;
        const ok = await confirm({
            title: t(later ? 'parentAdmin.broadcast.schedule.confirmTitle' : 'parentAdmin.broadcast.confirmTitle'),
            description: (
                <>
                    <span className="block">
                        {later
                            ? t('parentAdmin.broadcast.schedule.confirmText', { type: typeLabel, when, count: formatNumber(preview.reachable) })
                            : t('parentAdmin.broadcast.confirmText', { count: formatNumber(preview.reachable), type: typeLabel })}
                    </span>
                    {untested && <span className="mt-2 block font-medium text-warning">{t('parentAdmin.broadcast.test.untested')}</span>}
                </>
            ),
            confirmLabel: t(later ? 'parentAdmin.broadcast.schedule.action' : 'parentAdmin.broadcast.send'),
        });
        if (!ok) return;
        setBusy(true);
        setError('');
        setSuccess('');
        try {
            const created = await authorizedPost<{ total: number; scheduledAt: string | null }>(
                '/parent-notify/broadcasts',
                contentPayload(content, { audience, sendAt }, file),
                file ? 180_000 : undefined,
            );
            setSuccess(
                later
                    ? t('parentAdmin.broadcast.schedule.queued', { when: formatDateTime(created.scheduledAt ?? sendAt) })
                    : `${t('parentAdmin.broadcast.queued', { count: formatNumber(created.total) })} ${t('parentAdmin.broadcast.seeLog')}`,
            );
            setTexts({});
            setLanguage('uz');
            setButtonKind('NONE');
            setButtonUrl('');
            setButtonLabels({});
            setProtect(true);
            setScheduleMode('now');
            setTestOutcome(null);
            setTestError('');
            clearFile();
            if (later) scheduled.retry();
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card className="gap-4 p-4 sm:p-5">
            {dialog}
            <div>
                <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                    <Megaphone aria-hidden="true" className="size-4 text-primary" />
                    {t('parentAdmin.broadcast.title')}
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.description')}</p>
            </div>

            <BroadcastTemplates
                content={content}
                blockedReason={hasDraft ? t('parentAdmin.broadcast.templates.needText') : null}
                suggestedName={texts.uz?.title ?? ''}
                onApply={applyTemplate}
            />

            <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('parentAdmin.broadcast.type')}>
                    <SelectField
                        value={type}
                        onValueChange={(value) => setType(value as BroadcastType)}
                        options={BROADCAST_TYPES.map((value) => ({ value, label: t(`parentAdmin.broadcast.types.${value}`) }))}
                        aria-label={t('parentAdmin.broadcast.type')}
                    />
                </Field>
                <Field label={t('parentAdmin.broadcast.audience')}>
                    <SelectField
                        value={scope}
                        onValueChange={changeScope}
                        options={SCOPES.map((value) => ({ value, label: t(`parentAdmin.broadcast.scopes.${value}`) }))}
                        aria-label={t('parentAdmin.broadcast.audience')}
                    />
                </Field>
                {scope !== 'ALL' && (
                    <Field label={t('common.region')}>
                        <SelectField
                            value={regionId}
                            onValueChange={(value) => {
                                setRegionId(value);
                                setDistrictId('');
                                setSchoolId('');
                                setClassId('');
                            }}
                            placeholder={t('parentAdmin.broadcast.pick')}
                            options={options.regions}
                            aria-label={t('common.region')}
                        />
                    </Field>
                )}
                {(scope === 'DISTRICT' || scope === 'SCHOOL' || scope === 'CLASS') && (
                    <Field label={t('common.district')}>
                        <SelectField
                            value={districtId}
                            onValueChange={(value) => {
                                setDistrictId(value);
                                setSchoolId('');
                                setClassId('');
                            }}
                            placeholder={t('parentAdmin.broadcast.pick')}
                            options={options.districts}
                            aria-label={t('common.district')}
                        />
                    </Field>
                )}
                {(scope === 'SCHOOL' || scope === 'CLASS') && (
                    <Field label={t('common.school')}>
                        <SelectField
                            value={schoolId}
                            onValueChange={(value) => {
                                setSchoolId(value);
                                setClassId('');
                            }}
                            placeholder={t('parentAdmin.broadcast.pick')}
                            options={options.schools}
                            aria-label={t('common.school')}
                        />
                    </Field>
                )}
                {scope === 'CLASS' && schoolId && <ClassSelect schoolId={schoolId} value={classId} onChange={setClassId} />}
            </div>

            <div className="space-y-3">
                <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={language}
                    onValueChange={(next) => next && setLanguage(next)}
                    aria-label={t('parentAdmin.broadcast.language')}
                >
                    {BROADCAST_LANGUAGES.map((item) => {
                        const filled = Boolean(texts[item.code]?.body?.trim());
                        return (
                            <ToggleGroupItem key={item.code} value={item.code}>
                                {item.label}
                                {filled && <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />}
                                {item.code === 'uz' && <span aria-hidden="true">*</span>}
                            </ToggleGroupItem>
                        );
                    })}
                </ToggleGroup>
                <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.languageHint')}</p>
                <Field label={t('parentAdmin.broadcast.subject')} htmlFor="broadcast-title">
                    <Input
                        id="broadcast-title"
                        value={current.title}
                        maxLength={MAX_TITLE}
                        onChange={(event) => setField('title', event.target.value)}
                    />
                </Field>
                <Field
                    label={t('parentAdmin.broadcast.body')}
                    htmlFor="broadcast-body"
                    required={language === 'uz'}
                    hint={t('parentAdmin.broadcast.chars', { count: current.body.length, max: MAX_BODY })}
                >
                    <Textarea
                        id="broadcast-body"
                        value={current.body}
                        maxLength={MAX_BODY}
                        rows={5}
                        onChange={(event) => setField('body', event.target.value)}
                    />
                </Field>
                <Field label={t('parentAdmin.broadcast.button')} htmlFor="broadcast-button-kind" hint={t('parentAdmin.broadcast.buttonHint')}>
                    <SelectField
                        id="broadcast-button-kind"
                        value={buttonKind}
                        onValueChange={(value) => setButtonKind(value as ButtonKind)}
                        options={BUTTON_KINDS.map((value) => ({ value, label: t(`parentAdmin.broadcast.buttonKinds.${value}`) }))}
                        aria-label={t('parentAdmin.broadcast.button')}
                    />
                </Field>
                {buttonKind !== 'NONE' && (
                    <Field label={t('parentAdmin.broadcast.buttonLabel')} htmlFor="broadcast-button-label" required={language === 'uz'}>
                        <Input
                            id="broadcast-button-label"
                            value={buttonLabels[language] ?? ''}
                            maxLength={MAX_BUTTON_LABEL}
                            onChange={(event) => setButtonLabels((current) => ({ ...current, [language]: event.target.value }))}
                        />
                    </Field>
                )}
                {buttonKind === 'URL' && (
                    <Field
                        label={t('parentAdmin.broadcast.buttonUrl')}
                        htmlFor="broadcast-button-url"
                        required
                        hint={buttonUrl && !urlValid ? t('parentAdmin.broadcast.buttonUrlInvalid') : t('parentAdmin.broadcast.buttonUrlHint')}
                    >
                        <Input id="broadcast-button-url" type="url" inputMode="url" placeholder="https://" value={buttonUrl} onChange={(event) => setButtonUrl(event.target.value)} />
                    </Field>
                )}
            </div>

            <div className="space-y-2">
                <input
                    ref={fileInput}
                    type="file"
                    accept={ATTACH_ACCEPT}
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t('parentAdmin.broadcast.attach')}
                    onChange={(event) => pickFile(event.target.files?.[0])}
                />
                {file && attachment ? (
                    <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-2">
                        {previewUrl ? (
                            <img src={previewUrl} alt="" className="size-14 rounded-lg object-cover" />
                        ) : (
                            <span className="grid size-14 place-items-center rounded-lg bg-muted text-muted-foreground">
                                {(() => {
                                    const Icon = KIND_ICON[attachment.kind];
                                    return <Icon aria-hidden="true" className="size-6" />;
                                })()}
                            </span>
                        )}
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{file.name}</p>
                            <p className="text-xs text-muted-foreground">
                                {t(`parentAdmin.broadcast.kinds.${attachment.kind}`)} · {(file.size / 1024 / 1024).toFixed(1)} MB
                            </p>
                        </div>
                        <Button type="button" size="icon" variant="ghost" aria-label={t('parentAdmin.broadcast.attachRemove')} onClick={clearFile}>
                            <X aria-hidden="true" />
                        </Button>
                    </div>
                ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                        <Paperclip aria-hidden="true" />
                        {t('parentAdmin.broadcast.attach')}
                    </Button>
                )}
                <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.attachHint')}</p>
                {file && <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.attachCaption')}</p>}
                {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
            </div>

            <div className="space-y-1 rounded-xl border bg-muted/40 p-3 text-sm">
                {!audience ? (
                    <p className="text-muted-foreground">{t('parentAdmin.broadcast.pickAudience')}</p>
                ) : previewError ? (
                    <p role="alert" className="text-destructive">{previewError}</p>
                ) : preview ? (
                    <>
                        <p className="font-semibold">
                            {t('parentAdmin.broadcast.reach', {
                                count: formatNumber(preview.reachable),
                                children: formatNumber(preview.children),
                                schools: formatNumber(preview.schools),
                            })}
                        </p>
                        <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.reachHint')}</p>
                    </>
                ) : (
                    <p className="text-muted-foreground">…</p>
                )}
                <p className="text-xs leading-5 text-muted-foreground">
                    {later
                        ? t('parentAdmin.broadcast.schedule.reachNote')
                        : type === 'URGENT'
                          ? t('parentAdmin.broadcast.urgentNote')
                          : t('parentAdmin.broadcast.quietNote')}
                </p>
            </div>

            <div className="flex items-start gap-3 rounded-xl border p-3">
                <Checkbox id="broadcast-protect" checked={protect} onCheckedChange={(value) => setProtect(value === true)} className="mt-0.5" />
                <div className="space-y-0.5">
                    <Label htmlFor="broadcast-protect" className="text-sm font-semibold">
                        {t('parentAdmin.broadcast.protect')}
                    </Label>
                    <p className="text-xs leading-5 text-muted-foreground">{t('parentAdmin.broadcast.protectHint')}</p>
                </div>
            </div>

            <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1 text-xs leading-5 text-muted-foreground">
                    {botMissing ? (
                        <p>{t('parentAdmin.broadcast.test.noBot')}</p>
                    ) : notLinked ? (
                        <p>
                            {t('parentAdmin.broadcast.test.notLinked')}{' '}
                            <Link to="/me" className="font-medium text-primary underline underline-offset-2">
                                {t('parentAdmin.broadcast.test.linkProfile')}
                            </Link>
                        </p>
                    ) : (
                        <p>
                            {link.data?.username
                                ? t('parentAdmin.broadcast.test.hint', { username: link.data.username, language: languageName })
                                : t('parentAdmin.broadcast.test.hintNoName', { language: languageName })}
                        </p>
                    )}
                    {testError && <p role="alert" className="text-sm text-destructive">{testError}</p>}
                    {tested && (
                        <p role="status" className="font-medium text-success">
                            {t('parentAdmin.broadcast.test.sent')}
                            {tested.fallback ? ` ${t('parentAdmin.broadcast.test.sentFallback', { language: languageName })}` : ''}
                        </p>
                    )}
                </div>
                <Button type="button" variant="outline" className="shrink-0" disabled={!content || testing || busy || testBlocked} onClick={() => void sendTest()}>
                    {testing ? <Loader2 aria-hidden="true" className="animate-spin" /> : <FlaskConical aria-hidden="true" />}
                    {t('parentAdmin.broadcast.test.button')}
                </Button>
            </div>

            <BroadcastSchedule
                mode={scheduleMode}
                date={scheduleDate}
                time={scheduleTime}
                urgent={type === 'URGENT'}
                onModeChange={changeScheduleMode}
                onDateChange={setScheduleDate}
                onTimeChange={setScheduleTime}
            />

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {success && (
                <p role="status" className="text-sm font-medium text-success">
                    {success}
                </p>
            )}

            <div className="flex justify-end">
                <Button type="button" disabled={!ready} onClick={() => void send()}>
                    {later ? <CalendarClock aria-hidden="true" /> : <Send aria-hidden="true" />}
                    {later ? t('parentAdmin.broadcast.schedule.action') : t('parentAdmin.broadcast.send')}
                </Button>
            </div>

            <BroadcastScheduled items={scheduled.data ?? []} onChanged={scheduled.retry} />
        </Card>
    );
}
