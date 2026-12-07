import { useRef, useState } from 'react';
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { BulkResultDialog } from '@/components/users/BulkResultDialog';
import type { BulkRow } from '@/components/users/BulkResultDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { authorizedGet, authorizedPost } from '@/lib/auth-session';
import { downloadBlob } from '@/lib/device';

interface RowResult {
    row: number;
    login: string;
    fullName: string;
    password?: string;
    error?: string;
}

interface ImportResponse {
    dryRun: boolean;
    total: number;
    valid: number;
    created: RowResult[];
    errors: RowResult[];
}

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Foydalanuvchilar qo‘shilgach ro‘yxatni yangilash. */
    onImported: () => void;
}

/** Excel'dan ko‘p foydalanuvchi qo‘shish: shablon → tekshirish → qo‘shish → parollar. */
export function ImportUsersDialog({ open, onOpenChange, onImported }: Props) {
    const { t } = useTranslation();
    const inputRef = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<ImportResponse | null>(null);
    const [busy, setBusy] = useState<'check' | 'import' | 'template' | null>(null);
    const [error, setError] = useState('');
    const [result, setResult] = useState<ImportResponse | null>(null);

    function reset() {
        setFile(null);
        setPreview(null);
        setError('');
        if (inputRef.current) inputRef.current.value = '';
    }

    async function downloadTemplate() {
        setBusy('template');
        setError('');
        try {
            downloadBlob('foydalanuvchilar-shablon.xlsx', await authorizedGet<Blob>('/users/import-template', undefined, 'blob'));
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('users.import.failed'));
        } finally {
            setBusy(null);
        }
    }

    async function run(dryRun: boolean) {
        if (!file) return;
        setBusy(dryRun ? 'check' : 'import');
        setError('');
        try {
            const body = new FormData();
            body.append('file', file);
            const response = await authorizedPost<ImportResponse>(`/users/import?dryRun=${dryRun}`, body, 300_000);
            if (dryRun) setPreview(response);
            else {
                setResult(response);
                onImported();
                reset();
                onOpenChange(false);
            }
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('users.import.failed'));
        } finally {
            setBusy(null);
        }
    }

    const rows: BulkRow[] = result
        ? [
              ...result.created.map((item) => ({ login: item.login, fullName: item.fullName, ok: true, password: item.password })),
              ...result.errors.map((item) => ({ login: item.login, fullName: item.fullName, ok: false, error: `${t('users.import.row', { row: item.row })}: ${item.error ?? ''}` })),
          ]
        : [];

    return (
        <>
            <Dialog
                open={open}
                onOpenChange={(next) => {
                    if (busy) return;
                    if (!next) reset();
                    onOpenChange(next);
                }}
            >
                <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                    <DialogHeader>
                        <DialogTitle>{t('users.import.title')}</DialogTitle>
                        <DialogDescription>{t('users.import.description')}</DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3">
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void downloadTemplate()}>
                            {busy === 'template' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <FileSpreadsheet aria-hidden="true" />}
                            {t('users.import.template')}
                        </Button>

                        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed p-5 text-center text-sm hover:bg-muted/40">
                            <Upload aria-hidden="true" className="size-5 text-muted-foreground" />
                            <span className="font-medium">{file ? file.name : t('users.import.choose')}</span>
                            <span className="text-xs text-muted-foreground">{t('users.import.limits')}</span>
                            <input
                                ref={inputRef}
                                type="file"
                                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                                className="sr-only"
                                onChange={(event) => {
                                    setFile(event.target.files?.[0] ?? null);
                                    setPreview(null);
                                    setError('');
                                }}
                            />
                        </label>

                        {preview && (
                            <div className="space-y-2 rounded-xl bg-muted/40 p-3 text-sm">
                                <p className="font-semibold">{t('users.import.preview', { valid: preview.valid, total: preview.total })}</p>
                                {preview.errors.length > 0 && (
                                    <ul className="max-h-40 space-y-1 overflow-auto text-xs">
                                        {preview.errors.map((item) => (
                                            <li key={`${item.row}-${item.login}`} className="text-destructive">
                                                {t('users.import.row', { row: item.row })}: {item.error}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                {preview.valid > 0 && <p className="text-xs text-muted-foreground">{t('users.import.willCreate')}</p>}
                            </div>
                        )}

                        {error && (
                            <p role="alert" className="text-sm text-destructive">
                                {error}
                            </p>
                        )}
                    </div>

                    <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => onOpenChange(false)}>
                            {t('common.cancel')}
                        </Button>
                        <Button type="button" variant="outline" disabled={!file || busy !== null} onClick={() => void run(true)}>
                            {busy === 'check' && <Loader2 aria-hidden="true" className="animate-spin" />}
                            {t('users.import.check')}
                        </Button>
                        <Button type="button" disabled={!file || !preview || preview.valid === 0 || busy !== null} onClick={() => void run(false)}>
                            {busy === 'import' && <Loader2 aria-hidden="true" className="animate-spin" />}
                            {t('users.import.run', { count: preview?.valid ?? 0 })}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            <BulkResultDialog
                open={result !== null}
                onClose={() => setResult(null)}
                title={t('users.import.doneTitle')}
                summary={t('users.import.doneSummary', { created: result?.created.length ?? 0, failed: result?.errors.length ?? 0 })}
                rows={rows}
                withPasswords
                csvName="yangi-foydalanuvchilar.csv"
            />
        </>
    );
}
