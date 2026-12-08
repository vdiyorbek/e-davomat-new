import { useRef, useState } from 'react';
import { BookmarkPlus, LayoutTemplate, Loader2, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useApiQuery } from '@/hooks/useApiQuery';
import { authorizedDelete, authorizedGet, authorizedPost, authorizedPut } from '@/lib/auth-session';
import { formatDate } from '@/lib/date';

import { LANGUAGE_SHORT } from './broadcastContent';
import type { BroadcastContent, ButtonPayload } from './broadcastContent';

const MAX_NAME = 80;
const LIST_PATH = '/parent-notify/broadcast-templates';

interface TemplateSummary {
    id: number;
    name: string;
    type: string;
    languages: string[];
    preview: string;
    hasButton: boolean;
    protectContent: boolean;
    updatedAt: string;
}

/** Shablonning to‘liq ko‘rinishi (`GET /broadcast-templates/:id`). */
export interface BroadcastTemplate {
    id: number;
    name: string;
    type: string;
    texts: Record<string, { title?: string; body?: string }>;
    button: ButtonPayload | null;
    protectContent: boolean;
}

interface Props {
    /** Formadagi joriy mazmun; saqlab bo‘lmasa (o‘zbekcha matn yo‘q yoki tugma to‘liq emas) — `null`. */
    content: BroadcastContent | null;
    /** `content` bo‘sh bo‘lgandagi sabab (ko‘rsatiladi); `null` — shunchaki bo‘sh forma. */
    blockedReason: string | null;
    /** Nom uchun taklif (o‘zbekcha sarlavha). */
    suggestedName: string;
    /** Shablon tanlandi: forma holatini almashtiradi (kerak bo‘lsa avval tasdiq so‘raydi). `false` — qo‘llanmadi. */
    onApply: (template: BroadcastTemplate) => Promise<boolean>;
}

const normalizeName = (value: string) => value.replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/** Shablonlar: ro‘yxatdan tanlab qo‘llash, joriy matnni saqlash (bir xil nom — yangilash), o‘chirish. */
export function BroadcastTemplates({ content, blockedReason, suggestedName, onApply }: Props) {
    const { t } = useTranslation();
    const { confirm, dialog } = useConfirm();
    const list = useApiQuery<TemplateSummary[]>(LIST_PATH);
    const [listOpen, setListOpen] = useState(false);
    const [saveOpen, setSaveOpen] = useState(false);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState<number | 'save' | null>(null);
    const [listError, setListError] = useState('');
    const [saveError, setSaveError] = useState('');
    const [notice, setNotice] = useState('');
    const nameInput = useRef<HTMLInputElement>(null);

    const items = list.data ?? [];
    const existing = items.find((item) => normalizeName(item.name) === normalizeName(name));

    function openList() {
        setListError('');
        setNotice('');
        if (list.error) list.retry();
        setListOpen(true);
    }

    function openSave() {
        setSaveError('');
        setNotice('');
        setName(suggestedName.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME));
        setSaveOpen(true);
    }

    async function save() {
        if (!content) return;
        const cleanName = name.replace(/\s+/g, ' ').trim();
        if (!cleanName) return;
        setBusy('save');
        setSaveError('');
        try {
            const body = { name: cleanName, type: content.type, texts: content.texts, button: content.button, protectContent: content.protectContent };
            if (existing) await authorizedPut(`${LIST_PATH}/${existing.id}`, body);
            else await authorizedPost(LIST_PATH, body);
            setSaveOpen(false);
            setNotice(t(existing ? 'parentAdmin.broadcast.templates.updated' : 'parentAdmin.broadcast.templates.saved', { name: cleanName }));
            list.retry();
        } catch (err: unknown) {
            setSaveError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(null);
        }
    }

    async function apply(item: TemplateSummary) {
        setBusy(item.id);
        setListError('');
        try {
            const full = await authorizedGet<BroadcastTemplate>(`${LIST_PATH}/${item.id}`);
            setListOpen(false);
            if (await onApply(full)) setNotice(t('parentAdmin.broadcast.templates.applied', { name: full.name }));
        } catch (err: unknown) {
            setListError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(null);
        }
    }

    async function remove(item: TemplateSummary) {
        const ok = await confirm({
            title: t('parentAdmin.broadcast.templates.deleteTitle'),
            description: t('parentAdmin.broadcast.templates.deleteText', { name: item.name }),
            confirmLabel: t('parentAdmin.broadcast.templates.delete'),
            destructive: true,
        });
        if (!ok) return;
        setBusy(item.id);
        setListError('');
        try {
            await authorizedDelete(`${LIST_PATH}/${item.id}`);
            list.retry();
        } catch (err: unknown) {
            setListError(err instanceof Error ? err.message : t('parentAdmin.failed'));
        } finally {
            setBusy(null);
        }
    }

    return (
        <div className="space-y-2">
            {dialog}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={openList}>
                    <LayoutTemplate aria-hidden="true" />
                    {t('parentAdmin.broadcast.templates.open')}
                    {items.length > 0 && (
                        <span className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums text-muted-foreground">{items.length}</span>
                    )}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={!content} onClick={openSave}>
                    <BookmarkPlus aria-hidden="true" />
                    {t('parentAdmin.broadcast.templates.save')}
                </Button>
            </div>
            {!content && blockedReason && <p className="text-xs leading-5 text-muted-foreground">{blockedReason}</p>}
            {notice && (
                <p role="status" className="text-xs font-medium leading-5 text-success">
                    {notice}
                </p>
            )}

            <Dialog open={listOpen} onOpenChange={setListOpen}>
                <DialogContent className="max-h-[92dvh] gap-4 overflow-y-auto sm:max-w-xl" onOpenAutoFocus={(event) => event.preventDefault()}>
                    <DialogHeader>
                        <DialogTitle>{t('parentAdmin.broadcast.templates.title')}</DialogTitle>
                        <DialogDescription>{t('parentAdmin.broadcast.templates.description')}</DialogDescription>
                    </DialogHeader>
                    {listError && <p role="alert" className="text-sm text-destructive">{listError}</p>}
                    {list.error ? (
                        <div className="space-y-2">
                            <p role="alert" className="text-sm text-destructive">{list.error}</p>
                            <Button type="button" size="sm" variant="outline" onClick={list.retry}>
                                {t('common.retry')}
                            </Button>
                        </div>
                    ) : list.loading ? (
                        <p className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                            {t('common.loading')}
                        </p>
                    ) : items.length === 0 ? (
                        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t('parentAdmin.broadcast.templates.empty')}</p>
                    ) : (
                        <ul className="max-h-[55dvh] space-y-2 overflow-y-auto pr-1">
                            {items.map((item) => (
                                <li key={item.id} className="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="min-w-0 space-y-1">
                                        <p className="truncate text-sm font-semibold">{item.name}</p>
                                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                            <span>{t(`parentAdmin.broadcast.types.${item.type}`)}</span>
                                            <span aria-hidden="true">·</span>
                                            <span className="font-mono">{item.languages.map((code) => LANGUAGE_SHORT[code] ?? code).join(' ')}</span>
                                            {item.hasButton && (
                                                <>
                                                    <span aria-hidden="true">·</span>
                                                    <span>{t('parentAdmin.broadcast.templates.withButton')}</span>
                                                </>
                                            )}
                                            <span aria-hidden="true">·</span>
                                            <span className="tabular-nums">{formatDate(item.updatedAt)}</span>
                                        </p>
                                        <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{item.preview}</p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <Button type="button" size="sm" disabled={busy !== null} onClick={() => void apply(item)}>
                                            {busy === item.id && <Loader2 aria-hidden="true" className="animate-spin" />}
                                            {t('parentAdmin.broadcast.templates.apply')}
                                        </Button>
                                        <Button
                                            type="button"
                                            size="icon-sm"
                                            variant="ghost"
                                            disabled={busy !== null}
                                            aria-label={`${t('parentAdmin.broadcast.templates.delete')}: ${item.name}`}
                                            onClick={() => void remove(item)}
                                        >
                                            <Trash2 aria-hidden="true" />
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </DialogContent>
            </Dialog>

            <Dialog open={saveOpen} onOpenChange={(next) => busy !== 'save' && setSaveOpen(next)}>
                <DialogContent
                    className="max-h-[92dvh] gap-4 overflow-y-auto sm:max-w-md"
                    onOpenAutoFocus={(event) => {
                        event.preventDefault();
                        nameInput.current?.focus();
                    }}
                >
                    <form
                        className="space-y-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void save();
                        }}
                    >
                        <DialogHeader>
                            <DialogTitle>{t('parentAdmin.broadcast.templates.saveTitle')}</DialogTitle>
                            <DialogDescription>{t('parentAdmin.broadcast.templates.saveDescription')}</DialogDescription>
                        </DialogHeader>
                        <Field
                            label={t('parentAdmin.broadcast.templates.name')}
                            htmlFor="broadcast-template-name"
                            required
                            hint={existing ? undefined : t('parentAdmin.broadcast.chars', { count: name.length, max: MAX_NAME })}
                        >
                            <Input
                                id="broadcast-template-name"
                                ref={nameInput}
                                value={name}
                                maxLength={MAX_NAME}
                                placeholder={t('parentAdmin.broadcast.templates.namePlaceholder')}
                                onChange={(event) => setName(event.target.value)}
                            />
                        </Field>
                        {existing && <p className="text-xs leading-5 font-medium text-warning">{t('parentAdmin.broadcast.templates.overwrite')}</p>}
                        {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
                        <DialogFooter>
                            <Button type="button" variant="outline" disabled={busy === 'save'} onClick={() => setSaveOpen(false)}>
                                {t('common.cancel')}
                            </Button>
                            <Button type="submit" disabled={busy === 'save' || !name.trim()}>
                                {busy === 'save' && <Loader2 aria-hidden="true" className="animate-spin" />}
                                {existing ? t('parentAdmin.broadcast.templates.update') : t('parentAdmin.save')}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
