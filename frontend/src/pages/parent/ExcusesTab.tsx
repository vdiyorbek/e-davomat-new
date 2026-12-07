import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, FileText, Loader2, Paperclip, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SelectField } from '@/components/common/SelectField';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDate } from '@/lib/date';
import { parentRequest, parentUpload } from '@/lib/parent-api';
import type { ParentChild, ParentExcuse } from '@/types/parent';

const REASONS = ['ILLNESS', 'FAMILY', 'OTHER'] as const;
const TONE: Record<string, StatusTone> = { PENDING: 'info', ACTIVE: 'success', REJECTED: 'danger', CANCELLED: 'neutral' };
const MAX_BYTES = 5 * 1024 * 1024;

/** `YYYY-MM-DD` ga `days` kun qo‘shadi (UTC bilan, vaqt zonasi siljishisiz). */
function addDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** Ota-ona: farzandi uchun «darsga bormaslik» arizasi yuborish va holatini ko‘rish. */
export function ExcusesTab({ child, today }: { child: ParentChild; today: string }) {
    const { t } = useTranslation();
    const [items, setItems] = useState<ParentExcuse[] | null>(null);
    const [loadError, setLoadError] = useState('');
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState<string>('ILLNESS');
    const [from, setFrom] = useState(today);
    const [to, setTo] = useState(today);
    const [note, setNote] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);

    const [version, setVersion] = useState(0);

    useEffect(() => {
        let active = true;
        parentRequest<ParentExcuse[]>(`/children/${child.personId}/excuses`)
            .then((result) => {
                if (!active) return;
                setItems(result);
                setLoadError('');
            })
            .catch((cause: unknown) => {
                if (active) setLoadError(cause instanceof Error ? cause.message : t('parent.failed'));
            });
        return () => {
            active = false;
        };
    }, [child.personId, version, t]);

    function pickFile(next: File | null) {
        setError('');
        if (next && next.size > MAX_BYTES) {
            setFile(null);
            setError(t('parent.excuses.tooBig'));
            return;
        }
        setFile(next);
    }

    async function submit(event: FormEvent) {
        event.preventDefault();
        setError('');
        if (!file) return setError(t('parent.excuses.fileRequired'));
        if (to < from) return setError(t('parent.excuses.datesOrder'));
        setBusy(true);
        try {
            const form = new FormData();
            form.set('reason', reason);
            form.set('startDate', from);
            form.set('endDate', to);
            if (note.trim()) form.set('note', note.trim());
            form.set('file', file);
            await parentUpload(`/children/${child.personId}/excuses`, form);
            setDone(true);
            setOpen(false);
            setNote('');
            setFile(null);
            if (fileInput.current) fileInput.current.value = '';
            setVersion((value) => value + 1);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('parent.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="space-y-4">
            <Card className="gap-2 p-4">
                <h2 className="flex items-center gap-2 font-heading text-base font-bold">
                    <FileText aria-hidden="true" className="size-4 text-primary" />
                    {t('parent.excuses.title')}
                </h2>
                <p className="text-xs leading-5 text-muted-foreground">{t('parent.excuses.hint')}</p>
                {done && (
                    <p role="status" className="flex items-start gap-2 rounded-xl bg-success/10 px-3 py-2 text-xs text-success">
                        <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        {t('parent.excuses.sent')}
                    </p>
                )}
                {!open && (
                    <Button
                        type="button"
                        onClick={() => {
                            setOpen(true);
                            setDone(false);
                            setError('');
                        }}
                    >
                        <Plus aria-hidden="true" />
                        {t('parent.excuses.new')}
                    </Button>
                )}
            </Card>

            {open && (
                <Card className="p-4">
                    <form onSubmit={(event) => void submit(event)} className="space-y-3">
                        <p className="text-sm font-semibold">{child.lastName} {child.firstName}</p>
                        <div className="space-y-1.5">
                            <Label htmlFor="excuse-reason">{t('parent.excuses.reason')}</Label>
                            <SelectField id="excuse-reason" value={reason} onValueChange={setReason} options={REASONS.map((key) => ({ value: key, label: t(`parent.reasons.${key}`) }))} />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="excuse-from">{t('parent.excuses.from')}</Label>
                                <Input
                                    id="excuse-from"
                                    type="date"
                                    required
                                    min={addDays(today, -14)}
                                    max={addDays(today, 60)}
                                    value={from}
                                    onChange={(event) => {
                                        setFrom(event.target.value);
                                        if (to < event.target.value) setTo(event.target.value);
                                    }}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="excuse-to">{t('parent.excuses.to')}</Label>
                                <Input id="excuse-to" type="date" required min={from} max={addDays(today, 60)} value={to} onChange={(event) => setTo(event.target.value)} />
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="excuse-note">{t('parent.excuses.note')}</Label>
                            <Input id="excuse-note" value={note} maxLength={500} placeholder={t('parent.excuses.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="excuse-file">{t('parent.excuses.file')}</Label>
                            <input
                                ref={fileInput}
                                id="excuse-file"
                                type="file"
                                accept="image/*,application/pdf"
                                className="sr-only"
                                onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
                            />
                            <Button type="button" variant="outline" className="w-full justify-start" onClick={() => fileInput.current?.click()}>
                                <Paperclip aria-hidden="true" />
                                <span className="min-w-0 truncate">{file ? file.name : t('parent.excuses.chooseFile')}</span>
                            </Button>
                            <p className="text-[11px] leading-4 text-muted-foreground">{t('parent.excuses.fileHint')}</p>
                        </div>
                        {error && (
                            <p role="alert" className="text-xs text-destructive">
                                {error}
                            </p>
                        )}
                        <div className="flex gap-2">
                            <Button type="submit" disabled={busy} className="flex-1">
                                {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
                                {busy ? t('parent.excuses.sending') : t('parent.excuses.submit')}
                            </Button>
                            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                                {t('parent.excuses.cancel')}
                            </Button>
                        </div>
                    </form>
                </Card>
            )}

            <section aria-label={t('parent.excuses.list')} className="space-y-2">
                <h3 className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('parent.excuses.list')}</h3>
                {loadError && <p className="text-xs text-destructive">{loadError}</p>}
                {items === null && !loadError && <div className="h-16 animate-pulse rounded-2xl bg-muted/50" />}
                {items?.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('parent.excuses.empty')}</p>}
                {items?.map((item) => (
                    <Card key={item.id} className="gap-1.5 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold tabular-nums">
                                {formatDate(item.startDate)}
                                {item.endDate !== item.startDate && ` — ${formatDate(item.endDate)}`}
                            </p>
                            <StatusBadge tone={TONE[item.status] ?? 'neutral'}>{t(`parent.excuses.status.${item.status}`)}</StatusBadge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t(`parent.reasons.${item.reason}`, { defaultValue: item.reason })}
                            {item.reasonNote ? ` · ${item.reasonNote}` : ''}
                        </p>
                        {item.status === 'PENDING' && <p className="text-[11px] text-muted-foreground">{t('parent.excuses.pendingHint')}</p>}
                        {item.status === 'REJECTED' && item.rejectionReason && <p className="text-xs text-destructive">{t('parent.excuses.rejectedReason', { reason: item.rejectionReason })}</p>}
                    </Card>
                ))}
            </section>
        </div>
    );
}
