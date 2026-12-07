import { useState } from 'react';
import { CheckCircle2, CircleAlert, Info, Loader2, Search, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SelectField } from '@/components/common/SelectField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { authorizedGet } from '@/lib/auth-session';
import { formatDateTime } from '@/lib/date';
import { cn } from '@/lib/utils';

type CheckStatus = 'ok' | 'warn' | 'fail' | 'info';

interface Check {
    key: string;
    status: CheckStatus;
    values?: Record<string, string | number | null>;
}

interface Summary {
    ok: number;
    warn: number;
    fail: number;
}

interface SchoolReport {
    school: { id: number; name: string; district: string };
    checks: Check[];
    summary: Summary;
}

interface StudentReport {
    student: { pnfl: string; name: string; school: string | null; className: string | null };
    checks: Check[];
    summary: Summary;
    parents: {
        relation: string;
        phone: string;
        linked: boolean;
        blocked: boolean;
        prefs: { arrival: boolean; leave: boolean; absent: boolean; excuse: boolean };
    }[];
    events: { direction: string; at: string }[];
    messages: { kind: string; status: string; attempts: number; error: string | null; createdAt: string; sentAt: string | null }[];
}

interface SchoolOption {
    schoolId: number;
    name: string;
    district: string;
}

const ICON = { ok: CheckCircle2, warn: CircleAlert, fail: XCircle, info: Info } as const;
const TONE = {
    ok: 'text-success',
    warn: 'text-warning',
    fail: 'text-destructive',
    info: 'text-muted-foreground',
} as const;

function Summary({ summary }: { summary: Summary }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap gap-2">
            <StatusBadge tone="success">{t('parentAdmin.diagnose.summary.ok', { count: summary.ok })}</StatusBadge>
            <StatusBadge tone="warning">{t('parentAdmin.diagnose.summary.warn', { count: summary.warn })}</StatusBadge>
            <StatusBadge tone="danger">{t('parentAdmin.diagnose.summary.fail', { count: summary.fail })}</StatusBadge>
        </div>
    );
}

/** Bitta tekshiruv qatori: holat belgisi, sarlavha, natija va (muammo bo‘lsa) nima qilish kerak. */
function CheckRow({ check }: { check: Check }) {
    const { t } = useTranslation();
    const Icon = ICON[check.status];
    const base = `parentAdmin.diagnose.checks.${check.key}`;
    const values: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(check.values ?? {})) {
        values[key] = key === 'last' && typeof value === 'string' ? formatDateTime(value) : (value ?? '—');
    }
    const reason = typeof check.values?.reason === 'string' ? check.values.reason : '';
    const message = t([`${base}.${check.status}_${reason}`, `${base}.${check.status}`, `${base}.ok`], { ...values, defaultValue: '' });
    return (
        <li className="flex gap-3 py-3">
            <Icon aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', TONE[check.status])} />
            <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold">{t(`${base}.title`, { defaultValue: check.key })}</p>
                {message && <p className="text-sm [overflow-wrap:anywhere]">{message}</p>}
                {(check.status === 'fail' || check.status === 'warn') && (
                    <p className="text-xs leading-5 text-muted-foreground">{t(`${base}.fix`, { defaultValue: '' })}</p>
                )}
            </div>
        </li>
    );
}

function ChecksCard({ title, subtitle, summary, checks }: { title: string; subtitle?: string; summary: Summary; checks: Check[] }) {
    return (
        <Card className="gap-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="font-heading text-base font-bold">{title}</h3>
                    {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
                </div>
                <Summary summary={summary} />
            </div>
            <ul className="divide-y">
                {checks.map((check) => (
                    <CheckRow key={check.key} check={check} />
                ))}
            </ul>
        </Card>
    );
}

/** Super admin: ota-onalarga xabar yuborish zanjirini maktab yoki o‘quvchi bo‘yicha tekshirish. */
export function ParentDiagnose({ schools }: { schools: SchoolOption[] }) {
    const { t } = useTranslation();
    const [schoolId, setSchoolId] = useState('');
    const [pnfl, setPnfl] = useState('');
    const [busy, setBusy] = useState<'school' | 'student' | null>(null);
    const [error, setError] = useState('');
    const [school, setSchool] = useState<SchoolReport | null>(null);
    const [student, setStudent] = useState<StudentReport | null>(null);

    async function runSchool() {
        if (!schoolId) return;
        setBusy('school');
        setError('');
        try {
            setSchool(await authorizedGet<SchoolReport>(`/parent-notify/diagnose/school/${schoolId}`));
        } catch (cause: unknown) {
            setError(cause instanceof Error ? cause.message : t('parentAdmin.diagnose.failed'));
        } finally {
            setBusy(null);
        }
    }

    async function runStudent() {
        if (!/^\d{14}$/.test(pnfl)) {
            setError(t('parentAdmin.diagnose.pnflInvalid'));
            return;
        }
        setBusy('student');
        setError('');
        try {
            setStudent(await authorizedGet<StudentReport>(`/parent-notify/diagnose/student?pnfl=${pnfl}`));
        } catch (cause: unknown) {
            setStudent(null);
            setError(cause instanceof Error ? cause.message : t('parentAdmin.diagnose.failed'));
        } finally {
            setBusy(null);
        }
    }

    return (
        <div className="space-y-6">
            <Card className="gap-4 p-4 sm:p-5">
                <div>
                    <h2 className="font-heading text-base font-bold">{t('parentAdmin.diagnose.title')}</h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{t('parentAdmin.diagnose.description')}</p>
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-2">
                        <p className="text-sm font-semibold">{t('parentAdmin.diagnose.bySchool')}</p>
                        <div className="flex gap-2">
                            <div className="min-w-0 flex-1">
                                <SelectField
                                    value={schoolId}
                                    onValueChange={setSchoolId}
                                    placeholder={t('parentAdmin.schools.pick')}
                                    aria-label={t('parentAdmin.diagnose.bySchool')}
                                    options={schools.map((item) => ({ value: String(item.schoolId), label: `${item.name} · ${item.district}` }))}
                                />
                            </div>
                            <Button type="button" disabled={!schoolId || busy !== null} onClick={() => void runSchool()}>
                                {busy === 'school' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Search aria-hidden="true" />}
                                {t('parentAdmin.diagnose.run')}
                            </Button>
                        </div>
                    </div>
                    <div className="space-y-2">
                        <p className="text-sm font-semibold">{t('parentAdmin.diagnose.byStudent')}</p>
                        <div className="flex gap-2">
                            <Input
                                inputMode="numeric"
                                maxLength={14}
                                value={pnfl}
                                placeholder={t('parentAdmin.diagnose.pnflPlaceholder')}
                                aria-label={t('parentAdmin.diagnose.byStudent')}
                                onChange={(event) => setPnfl(event.target.value.replace(/\D/g, ''))}
                                onKeyDown={(event) => event.key === 'Enter' && void runStudent()}
                            />
                            <Button type="button" disabled={pnfl.length !== 14 || busy !== null} onClick={() => void runStudent()}>
                                {busy === 'student' ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Search aria-hidden="true" />}
                                {t('parentAdmin.diagnose.run')}
                            </Button>
                        </div>
                    </div>
                </div>
                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
            </Card>

            {school && (
                <ChecksCard
                    title={school.school.name}
                    subtitle={school.school.district}
                    summary={school.summary}
                    checks={school.checks}
                />
            )}

            {student && (
                <>
                    <ChecksCard
                        title={student.student.name}
                        subtitle={[student.student.school, student.student.className, student.student.pnfl].filter(Boolean).join(' · ')}
                        summary={student.summary}
                        checks={student.checks}
                    />
                    {student.parents.length > 0 && (
                        <Card className="gap-3 p-4 sm:p-5">
                            <h3 className="font-heading text-base font-bold">{t('parentAdmin.diagnose.parents')}</h3>
                            <ul className="divide-y text-sm">
                                {student.parents.map((parent, index) => (
                                    <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                        <span>
                                            {t(`parentAdmin.diagnose.relation.${parent.relation}`, { defaultValue: parent.relation })} · <span className="font-mono text-xs">{parent.phone}</span>
                                        </span>
                                        <span className="flex flex-wrap gap-1.5">
                                            {parent.blocked ? (
                                                <StatusBadge tone="danger">{t('parentAdmin.diagnose.blocked')}</StatusBadge>
                                            ) : parent.linked ? (
                                                <StatusBadge tone="success">{t('parentAdmin.diagnose.linked')}</StatusBadge>
                                            ) : (
                                                <StatusBadge tone="warning">{t('parentAdmin.diagnose.notLinked')}</StatusBadge>
                                            )}
                                            {parent.linked &&
                                                (['arrival', 'leave', 'absent', 'excuse'] as const).map((pref) => (
                                                    <StatusBadge key={pref} tone={parent.prefs[pref] ? 'neutral' : 'warning'}>
                                                        {t(`parentAdmin.diagnose.prefs.${pref}`)}: {parent.prefs[pref] ? t('parentAdmin.diagnose.prefOn') : t('parentAdmin.diagnose.prefOff')}
                                                    </StatusBadge>
                                                ))}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}
                    <Card className="gap-3 p-4 sm:p-5">
                        <h3 className="font-heading text-base font-bold">{t('parentAdmin.diagnose.recentMessages')}</h3>
                        {student.messages.length === 0 ? (
                            <p className="text-sm text-muted-foreground">{t('parentAdmin.diagnose.noMessages')}</p>
                        ) : (
                            <ul className="divide-y text-sm">
                                {student.messages.map((message, index) => (
                                    <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                        <span className="tabular-nums">
                                            {formatDateTime(message.createdAt)} · {message.kind}
                                        </span>
                                        <span className="flex items-center gap-2">
                                            {message.error && <span className="max-w-64 truncate text-xs text-destructive">{message.error}</span>}
                                            <StatusBadge tone={message.status === 'SENT' ? 'success' : message.status === 'FAILED' ? 'danger' : 'neutral'}>{message.status}</StatusBadge>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {student.events.length > 0 && (
                            <p className="text-xs text-muted-foreground tabular-nums">
                                {t('parentAdmin.diagnose.todayEvents')}: {student.events.map((e) => `${e.direction} ${formatDateTime(e.at)}`).join(' · ')}
                            </p>
                        )}
                    </Card>
                </>
            )}
        </div>
    );
}
