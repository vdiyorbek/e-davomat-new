import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { downloadCsv } from '@/lib/device';

export interface BulkRow {
    login: string;
    fullName: string;
    ok: boolean;
    error?: string;
    password?: string;
}

interface Props {
    open: boolean;
    onClose: () => void;
    title: string;
    summary: string;
    rows: BulkRow[];
    /** Yaratilgan/tiklangan parollar bormi (faqat bir marta ko‘rsatiladi). */
    withPasswords: boolean;
    csvName: string;
}

/** Ommaviy amal natijasi: bajarilganlar, xatolar va (bo‘lsa) vaqtinchalik parollar. */
export function BulkResultDialog({ open, onClose, title, summary, rows, withPasswords, csvName }: Props) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const withPassword = rows.filter((row) => row.ok && row.password);
    const failed = rows.filter((row) => !row.ok);

    async function copyAll() {
        const text = withPassword.map((row) => `${row.fullName}\t${row.login}\t${row.password}`).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    }

    function exportCsv() {
        downloadCsv(csvName, [
            [t('common.fullName'), t('profile.login'), t('users.bulk.password')],
            ...withPassword.map((row) => [row.fullName, row.login, row.password ?? '']),
        ]);
    }

    return (
        <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{summary}</DialogDescription>
                </DialogHeader>

                {withPasswords && withPassword.length > 0 && (
                    <div className="space-y-2">
                        <p className="text-xs leading-5 text-muted-foreground">{t('users.bulk.passwordsNote')}</p>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={() => void copyAll()}>
                                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                {copied ? t('users.reset.copied') : t('users.bulk.copyAll')}
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={exportCsv}>
                                <Download aria-hidden="true" />
                                {t('users.bulk.downloadCsv')}
                            </Button>
                        </div>
                        <div className="max-h-72 overflow-auto rounded-xl border">
                            <table className="w-full text-sm">
                                <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                                    <tr>
                                        <th className="px-3 py-2 font-semibold">{t('common.fullName')}</th>
                                        <th className="px-3 py-2 font-semibold">{t('profile.login')}</th>
                                        <th className="px-3 py-2 font-semibold">{t('users.bulk.password')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y">
                                    {withPassword.map((row) => (
                                        <tr key={row.login}>
                                            <td className="px-3 py-2">{row.fullName}</td>
                                            <td className="px-3 py-2 font-mono text-xs">{row.login}</td>
                                            <td className="px-3 py-2 font-mono font-semibold select-all">{row.password}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {failed.length > 0 && (
                    <div className="space-y-2">
                        <p className="text-sm font-semibold text-destructive">{t('users.bulk.errors', { count: failed.length })}</p>
                        <ul className="max-h-48 space-y-1 overflow-auto rounded-xl border p-3 text-sm">
                            {failed.map((row, index) => (
                                <li key={`${row.login}-${index}`}>
                                    <span className="font-medium">{row.fullName || row.login || '—'}</span>
                                    {row.login && row.fullName && <span className="text-muted-foreground"> · @{row.login}</span>}
                                    <span className="block text-xs text-destructive">{row.error}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <div className="flex justify-end">
                    <Button type="button" onClick={onClose}>
                        {t('users.reset.close')}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
