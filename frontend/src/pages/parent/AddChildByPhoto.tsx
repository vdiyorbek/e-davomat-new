import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, Loader2, ScanFace, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { parentRequest, parentUpload } from '@/lib/parent-api';
import type { ParentMe } from '@/types/parent';

interface Candidate {
    personId: number;
    name: string;
    className: string | null;
    percent: number;
}

interface SearchResult {
    status: 'MATCHED' | 'NOT_MATCHED' | 'NO_FACE' | 'MANY_FACES' | 'SMALL_FACE' | 'NO_CANDIDATES' | 'ERROR';
    matched: { personId: number; name: string } | null;
    candidates: Candidate[];
}

/** Telefon rasmi katta bo‘ladi: yuklashdan oldin 1600 px gacha kichraytiriladi (serverga ham shu yetarli). */
async function prepareImage(file: File): Promise<Blob> {
    try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const context = canvas.getContext('2d');
        if (!context) return file;
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        return blob ?? file;
    } catch {
        return file;
    }
}

function todayIso(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Mini App: farzandni rasm va tug‘ilgan sana orqali qo‘shish (qidirish → tanlash/tasdiqlash → ota yoki ona). */
export function AddChildByPhoto({ onDone, onCancel }: { onDone: (next: ParentMe) => void; onCancel: () => void }) {
    const { t } = useTranslation();
    const [date, setDate] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState('');
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<SearchResult | null>(null);
    const [picked, setPicked] = useState<{ personId: number; name: string } | null>(null);
    const input = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    async function search(event: FormEvent) {
        event.preventDefault();
        setError('');
        if (!date) return setError(t('parent.addChild.needDate'));
        if (!file) return setError(t('parent.addChild.needPhoto'));
        setBusy(true);
        try {
            const form = new FormData();
            form.set('date', date);
            form.set('file', await prepareImage(file), 'child.jpg');
            const next = await parentUpload<SearchResult>('/children/face-search', form);
            setResult(next);
            setPicked(next.matched);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('parent.failed'));
        } finally {
            setBusy(false);
        }
    }

    async function confirm(relation: 'FATHER' | 'MOTHER') {
        if (!picked) return;
        setBusy(true);
        setError('');
        try {
            const result = await parentRequest<{ added: boolean; pending?: boolean }>('/children/face-confirm', { method: 'POST', body: { personId: picked.personId, relation } });
            if (result.pending) {
                setPending(true);
                return;
            }
            onDone(await parentRequest<ParentMe>('/me'));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('parent.failed'));
        } finally {
            setBusy(false);
        }
    }

    const failed = result && !result.matched && result.candidates.length === 0;

    if (pending) {
        return (
            <Card className="gap-4 p-4">
                <p role="status" className="rounded-xl border border-warning/50 bg-warning/10 p-4 text-sm leading-6">
                    {t('parent.addChild.pending')}
                </p>
                <Button type="button" variant="outline" onClick={onCancel}>
                    {t('parent.addChild.close')}
                </Button>
            </Card>
        );
    }

    return (
        <Card className="gap-4 p-4">
            <div>
                <h3 className="flex items-center gap-2 font-heading text-base font-bold">
                    <ScanFace aria-hidden="true" className="size-4 text-primary" />
                    {t('parent.addChild.title')}
                </h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parent.addChild.hint')}</p>
            </div>

            {(!result || failed) && (
                <form onSubmit={(event) => void search(event)} className="space-y-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="child-date">{t('parent.addChild.date')}</Label>
                        <Input id="child-date" type="date" required min="1995-01-01" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="child-photo">{t('parent.addChild.photo')}</Label>
                        <input ref={input} id="child-photo" type="file" accept="image/*" className="sr-only" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
                        {preview ? (
                            <button type="button" onClick={() => input.current?.click()} className="block w-full overflow-hidden rounded-xl border">
                                <img src={preview} alt={t('parent.addChild.photo')} className="max-h-64 w-full object-cover" />
                            </button>
                        ) : (
                            <Button type="button" variant="outline" className="w-full" onClick={() => input.current?.click()}>
                                {t('parent.addChild.choose')}
                            </Button>
                        )}
                        <p className="text-[11px] leading-4 text-muted-foreground">{t('parent.addChild.photoHint')}</p>
                    </div>
                    {failed && result && (
                        <p role="alert" className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs">
                            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                            {t(`parent.addChild.status.${result.status}`)}
                        </p>
                    )}
                    {error && (
                        <p role="alert" className="text-xs text-destructive">
                            {error}
                        </p>
                    )}
                    <div className="flex gap-2">
                        <Button type="submit" disabled={busy} className="flex-1">
                            {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
                            {busy ? t('parent.addChild.searching') : failed ? t('parent.addChild.retry') : t('parent.addChild.search')}
                        </Button>
                        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
                            {t('parent.excuses.cancel')}
                        </Button>
                    </div>
                </form>
            )}

            {result && !failed && !picked && (
                <div className="space-y-3">
                    <p className="text-sm font-semibold">{t('parent.addChild.pickTitle')}</p>
                    <ul className="space-y-2">
                        {result.candidates.map((item) => (
                            <li key={item.personId}>
                                <Button type="button" variant="outline" className="h-auto w-full justify-between gap-3 py-2.5 text-left" onClick={() => setPicked({ personId: item.personId, name: item.name })}>
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-medium">{item.name}</span>
                                        {item.className && <span className="block text-xs text-muted-foreground">{item.className}</span>}
                                    </span>
                                    <span className="shrink-0 tabular-nums text-sm font-semibold">{item.percent}%</span>
                                </Button>
                            </li>
                        ))}
                    </ul>
                    <p className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-xs leading-5">
                        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                        {t('parent.addChild.pickWarning')}
                    </p>
                    <Button type="button" variant="ghost" onClick={() => setResult(null)}>
                        {t('parent.addChild.none')}
                    </Button>
                </div>
            )}

            {picked && (
                <div className="space-y-3">
                    <p className="flex items-center gap-2 text-sm font-semibold">
                        <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
                        {t('parent.addChild.found', { name: picked.name })}
                    </p>
                    <p className="text-sm">{t('parent.addChild.relation')}</p>
                    <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant="outline" disabled={busy} onClick={() => void confirm('FATHER')}>
                            {t('parent.addChild.father')}
                        </Button>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => void confirm('MOTHER')}>
                            {t('parent.addChild.mother')}
                        </Button>
                    </div>
                    {error && (
                        <p role="alert" className="text-xs text-destructive">
                            {error}
                        </p>
                    )}
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => { setPicked(null); setResult(null); }}>
                        {t('parent.excuses.cancel')}
                    </Button>
                </div>
            )}
        </Card>
    );
}
