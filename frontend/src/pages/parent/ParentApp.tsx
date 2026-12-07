import { useCallback, useEffect, useId, useState } from 'react';
import { CalendarDays, FileText, ChevronLeft, ChevronRight, Clock, RefreshCw, ScanFace, Settings, TriangleAlert, UserRound } from 'lucide-react';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';

import { ExcusesTab } from '@/pages/parent/ExcusesTab';
import { SettingsTab } from '@/pages/parent/SettingsTab';
import { StatusBadge } from '@/components/common/StatusBadge';
import type { StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { monthName, weekdayIndex, weekdayName, formatDate, formatDateLong, formatTime } from '@/lib/date';
import { enterFullscreen, loadTelegram, parentBlob, parentRequest, ParentApiError, telegramApp } from '@/lib/parent-api';
import { cn } from '@/lib/utils';
import type { DayStatus, ParentChild, ParentDay, ParentMe, ParentMonth, ParentToday, ParentTodayItem } from '@/types/parent';

const TONE: Record<string, StatusTone> = {
    left: 'success',
    inside: 'success',
    absent: 'danger',
    excused: 'info',
    day_off: 'neutral',
    anomaly: 'warning',
};

/** Kalendar katagi: holatga qarab fon va raqam rangi. */
const CELL: Record<string, string> = {
    left: 'bg-success/15 text-[color-mix(in_oklch,var(--success),var(--foreground)_30%)]',
    inside: 'bg-success/15 text-[color-mix(in_oklch,var(--success),var(--foreground)_30%)]',
    absent: 'bg-destructive/12 text-destructive',
    excused: 'bg-info/15 text-[color-mix(in_oklch,var(--info),var(--foreground)_25%)]',
    anomaly: 'bg-muted text-muted-foreground',
    late: 'bg-warning/20 text-[color-mix(in_oklch,var(--warning),var(--foreground)_62%)]',
    day_off: 'text-muted-foreground/50',
    unknown: 'text-muted-foreground/40',
};

const DOT: Record<string, string> = {
    left: 'bg-success',
    inside: 'bg-success',
    absent: 'bg-destructive',
    excused: 'bg-info',
    anomaly: 'bg-muted-foreground/60',
    late: 'bg-warning',
    day_off: 'bg-muted-foreground/40',
    unknown: 'bg-transparent',
};

type TabKey = 'attendance' | 'excuses' | 'settings';

/** Hammasi bosh harfda yozilgan ismni «Familiya Ism» ko‘rinishiga keltiradi. */
function niceName(value: string): string {
    const text = value.trim();
    if (text === '' || text !== text.toUpperCase() || text === text.toLowerCase()) return text;
    return text.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** Farzand rasmi; rasm yo‘q yoki yuklanmasa — oddiy belgi. */
function ChildAvatar({ personId, hasPhoto, className }: { personId: number; hasPhoto: boolean; className?: string }) {
    // Holat shu farzandga bog‘langan: boshqa farzandga o‘tganda eski rasm ko‘rinmaydi.
    const [loaded, setLoaded] = useState<{ personId: number; url: string } | null>(null);

    useEffect(() => {
        if (!hasPhoto) return;
        const controller = new AbortController();
        let objectUrl = '';
        parentBlob(`/children/${personId}/photo`, controller.signal)
            .then((blob) => {
                if (controller.signal.aborted) return;
                objectUrl = URL.createObjectURL(blob);
                setLoaded({ personId, url: objectUrl });
            })
            .catch(() => undefined);
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [personId, hasPhoto]);

    const url = hasPhoto && loaded?.personId === personId ? loaded.url : '';

    return (
        <div className={cn('grid size-16 shrink-0 place-items-center overflow-hidden rounded-full border bg-muted text-muted-foreground', className)}>
            {url ? <img src={url} alt="" className="size-full object-cover" /> : <UserRound aria-hidden="true" className="size-[45%]" />}
        </div>
    );
}

function statusKey(status: DayStatus): string {
    return ['left', 'inside', 'absent', 'excused', 'day_off', 'anomaly'].includes(status) ? status : 'unknown';
}

/** O‘tgan kunlarda «Maktabda» deyilmaydi: u kuni farzand kelgan (chiqish qayd etilmagan bo‘lishi mumkin). */
function dayKey(status: DayStatus, date: string, today: string): string {
    const key = statusKey(status);
    return key === 'inside' && date < today ? 'left' : key;
}

function shiftMonth(month: string, delta: number): string {
    const [year = 2026, mon = 1] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Oylik ma’lumot: farzand yoki oy o‘zgarganda eski natija ko‘rsatilmaydi. */
function useMonth(personId: number, month: string, version = 0) {
    const { t } = useTranslation();
    const key = `${personId}:${month}:${version}`;
    const [loaded, setLoaded] = useState<{ key: string; data?: ParentMonth; error?: string } | null>(null);

    useEffect(() => {
        let active = true;
        parentRequest<ParentMonth>(`/children/${personId}/attendance?month=${month}`)
            .then((result) => active && setLoaded({ key, data: result }))
            .catch((err: unknown) => active && setLoaded({ key, error: err instanceof Error ? err.message : t('parent.failed') }));
        return () => {
            active = false;
        };
    }, [personId, month, key, t]);

    return {
        data: loaded?.key === key ? (loaded.data ?? null) : null,
        error: loaded?.key === key ? (loaded.error ?? '') : '',
    };
}

/** Farzand biriktirilmagan: animatsiyali abstrakt belgi va «Farzand qo‘shish» tugmasi. Harakat faqat `motion-safe` bo‘lsa ishlaydi. */
function NoChildren({ canAdd, onAdd }: { canAdd: boolean; onAdd: () => void }) {
    const { t } = useTranslation();
    return (
        <Card className="items-center gap-4 p-6 text-center">
            <div aria-hidden="true" className="relative mx-auto size-36">
                <div className="absolute inset-0 rounded-full bg-brand-gradient opacity-20 blur-2xl motion-safe:animate-pulse" />
                <div className="absolute inset-3 rounded-full border-2 border-dashed border-primary/40 motion-safe:animate-spin [animation-duration:16s]" />
                <div className="absolute inset-8 rounded-full border-2 border-primary/50 motion-safe:animate-spin [animation-direction:reverse] [animation-duration:10s]" />
                <div className="absolute left-1/2 top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-gradient shadow-lg" />
            </div>
            <div className="space-y-1.5">
                <h2 className="font-heading text-base font-bold text-foreground">{t('parent.emptyChildren.title')}</h2>
                <p className="text-sm leading-5 text-muted-foreground">{t('parent.emptyChildren.text')}</p>
            </div>
            {canAdd && (
                <Button type="button" className="w-full" onClick={onAdd}>
                    <ScanFace aria-hidden="true" />
                    {t('parent.emptyChildren.add')}
                </Button>
            )}
        </Card>
    );
}

/** Terminal olgan rasm (faqat maktab ruxsat bergan bo‘lsa serverdan keladi). Bosilsa kattalashadi. */
function EventPhoto({
    personId,
    date,
    direction,
    label,
    className,
}: {
    personId: number;
    date: string;
    direction: 'in' | 'out';
    label: string;
    className?: string;
}) {
    const key = `${personId}:${date}:${direction}`;
    const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const [open, setOpen] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        let objectUrl = '';
        parentBlob(`/children/${personId}/photos/${date}/${direction}`, controller.signal)
            .then((blob) => {
                if (controller.signal.aborted) return;
                objectUrl = URL.createObjectURL(blob);
                setLoaded({ key, url: objectUrl });
            })
            .catch(() => {
                if (!controller.signal.aborted) setFailed(key);
            });
        return () => {
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [personId, date, direction, key]);

    if (failed === key) return null;
    const url = loaded?.key === key ? loaded.url : '';

    return (
        <>
            <Button
                type="button"
                variant="bare"
                size="auto"
                disabled={!url}
                onClick={() => setOpen(true)}
                aria-label={label}
                className={cn('relative overflow-hidden rounded-xl border-border bg-muted', className ?? 'aspect-[3/4] w-full')}
            >
                {url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="absolute inset-0 animate-pulse bg-muted" aria-hidden="true" />}
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-w-sm gap-3 p-3">
                    <DialogTitle className="text-sm">{label}</DialogTitle>
                    {url && <img src={url} alt="" className="max-h-[70svh] w-full rounded-lg object-contain" />}
                </DialogContent>
            </Dialog>
        </>
    );
}

function TimesLine({ day, className }: { day: ParentDay; className?: string }) {
    const { t } = useTranslation();
    if (!day.firstInTime && !day.lastOutTime) return null;
    return (
        <p className={cn('text-sm tabular-nums', className)}>
            {day.firstInTime && <span>{t('parent.arrived', { time: formatTime(day.firstInTime) })}</span>}
            {day.firstInTime && day.lastOutTime && ' · '}
            {day.lastOutTime && <span>{t('parent.left', { time: formatTime(day.lastOutTime) })}</span>}
        </p>
    );
}

/** Yuqoridagi gradient karta: farzand va bugungi holat. */
function Hero({ child, today, item }: { child: ParentChild; today: string; item: ParentTodayItem | null }) {
    const { t } = useTranslation();
    const key = item ? statusKey(item.status) : 'unknown';
    const dot = key === 'absent' ? 'bg-destructive' : item?.lateMinutes ? 'bg-warning' : key === 'left' || key === 'inside' ? 'bg-success' : 'bg-white/70';
    const dayData: ParentDay | null = item
        ? { date: today, status: item.status, firstInTime: item.firstInTime, lastOutTime: item.lastOutTime, hasInPhoto: item.hasInPhoto, hasOutPhoto: false, excuse: null }
        : null;

    return (
        <section className="relative overflow-hidden rounded-3xl bg-brand-gradient p-5 text-white shadow-lg">
            <div aria-hidden="true" className="pointer-events-none absolute -top-12 -right-10 size-44 rounded-full bg-white/10" />
            <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 -left-10 size-48 rounded-full bg-white/10" />
            <div className="relative flex items-center gap-4">
                <ChildAvatar personId={child.personId} hasPhoto={child.hasPhoto} className="size-[72px] border-white/40 ring-2 ring-white/50" />
                <div className="min-w-0">
                    <h1 className="font-heading text-xl leading-tight font-bold [overflow-wrap:anywhere]">
                        {niceName(`${child.lastName} ${child.firstName}`)}
                    </h1>
                    <p className="mt-0.5 text-sm text-white/80">{[child.schoolName, child.className].filter(Boolean).join(' · ')}</p>
                </div>
            </div>
            <div className="relative mt-5 rounded-2xl bg-white/15 p-4 ring-1 ring-white/20 backdrop-blur-sm">
                <p className="text-xs font-semibold tracking-wide text-white/75 uppercase">
                    {t('parent.today')} · {formatDate(today)}
                </p>
                {item ? (
                    <>
                        <div className="mt-1.5 flex items-center gap-2.5">
                            <span aria-hidden="true" className={cn('size-3 rounded-full ring-2 ring-white/60', dot)} />
                            <p className="font-heading text-2xl leading-none font-bold">
                                {item.status === 'no_record' || key === 'unknown' ? t('parent.noDataToday') : t(`parent.status.${key}`)}
                            </p>
                        </div>
                        {dayData && <TimesLine day={dayData} className="mt-2 text-white/85" />}
                        {item.lateMinutes ? (
                            <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-white">
                                <Clock aria-hidden="true" className="size-4" />
                                {t('parent.late', { minutes: item.lateMinutes })}
                            </p>
                        ) : null}
                        {item.hasInPhoto && (
                            <EventPhoto
                                personId={child.personId}
                                date={today}
                                direction="in"
                                label={t('parent.arrived', { time: formatTime(item.firstInTime ?? '') })}
                                className="absolute top-4 right-4 size-16 border-white/40 ring-2 ring-white/40"
                            />
                        )}
                    </>
                ) : (
                    <div className="mt-2 h-8 w-40 animate-pulse rounded-lg bg-white/20" aria-busy="true" />
                )}
            </div>
        </section>
    );
}

/** Farzand tanlash: bir nechta bo‘lsa, rasmli tugmalar. */
function ChildPicker({ children, value, onChange, today }: { children: ParentChild[]; value: number | null; onChange: (id: number) => void; today: ParentTodayItem[] }) {
    const { t } = useTranslation();
    return (
        <div role="group" aria-label={t('parent.child')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {children.map((item) => {
                const active = item.personId === value;
                const todayItem = today.find((entry) => entry.personId === item.personId);
                const dotClass = !todayItem
                    ? 'bg-transparent'
                    : todayItem.status === 'absent'
                      ? 'bg-destructive'
                      : todayItem.lateMinutes
                        ? 'bg-warning'
                        : todayItem.status === 'left' || todayItem.status === 'inside'
                          ? 'bg-success'
                          : 'bg-muted-foreground/40';
                return (
                    <Button
                        key={item.personId}
                        type="button"
                        variant="bare"
                        size="auto"
                        aria-pressed={active}
                        onClick={() => onChange(item.personId)}
                        className={cn(
                            'shrink-0 items-center gap-2 rounded-full border-border py-1.5 pr-4 pl-1.5 text-sm font-semibold',
                            active ? 'border-transparent bg-brand-gradient text-white shadow-md' : 'bg-card text-foreground',
                        )}
                    >
                        <ChildAvatar personId={item.personId} hasPhoto={item.hasPhoto} className="size-8" />
                        {niceName(item.firstName)}
                        <span aria-hidden="true" className={cn('size-2 rounded-full', active ? 'ring-1 ring-white/70' : '', dotClass)} />
                    </Button>
                );
            })}
        </div>
    );
}

/** Oylik davomat foizi: kelgan / (kelgan + kelmagan). */
function Ring({ percent }: { percent: number | null }) {
    const id = useId().replace(/:/g, '');
    const radius = 36;
    const circumference = 2 * Math.PI * radius;
    return (
        <div className="relative size-24 shrink-0">
            <svg viewBox="0 0 88 88" className="size-full -rotate-90" aria-hidden="true">
                <defs>
                    <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="var(--gradient-from)" />
                        <stop offset="100%" stopColor="var(--gradient-to)" />
                    </linearGradient>
                </defs>
                <circle cx="44" cy="44" r={radius} fill="none" strokeWidth="9" className="stroke-muted" />
                {percent !== null && (
                    <circle
                        cx="44"
                        cy="44"
                        r={radius}
                        fill="none"
                        strokeWidth="9"
                        strokeLinecap="round"
                        stroke={`url(#${id})`}
                        strokeDasharray={`${(circumference * percent) / 100} ${circumference}`}
                    />
                )}
            </svg>
            <p className="absolute inset-0 grid place-items-center font-heading text-xl font-bold tabular-nums">{percent === null ? '—' : `${percent}%`}</p>
        </div>
    );
}

function MonthCalendar({
    month,
    days,
    today,
    selected,
    onSelect,
}: {
    month: string;
    days: ParentMonth['days'];
    today: string;
    selected: string | null;
    onSelect: (date: string) => void;
}) {
    const { t } = useTranslation();
    const offset = weekdayIndex(`${month}-01`);
    return (
        <div>
            <div className="mb-1.5 grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-muted-foreground">
                {Array.from({ length: 7 }, (_, index) => (
                    <span key={index}>{weekdayName(index, 'short')}</span>
                ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
                {Array.from({ length: offset }, (_, index) => (
                    <div key={`blank-${index}`} aria-hidden="true" />
                ))}
                {[...days].sort((left, right) => left.date.localeCompare(right.date)).map((day) => {
                    const baseKey = dayKey(day.status, day.date, today);
                    const key = day.lateMinutes && (baseKey === 'left' || baseKey === 'inside') ? 'late' : baseKey;
                    const future = day.date > today;
                    const isSelected = day.date === selected;
                    return (
                        <Button
                            key={day.date}
                            type="button"
                            variant="bare"
                            size="auto"
                            disabled={future}
                            aria-pressed={isSelected}
                            aria-label={`${formatDateLong(day.date)}${future ? '' : `, ${t(`parent.status.${key === 'late' ? 'left' : key}`)}${day.lateMinutes ? `, ${t('parent.late', { minutes: day.lateMinutes })}` : ''}`}`}
                            onClick={() => onSelect(day.date)}
                            className={cn(
                                'relative grid aspect-square place-items-center rounded-xl text-sm font-semibold tabular-nums transition-shadow',
                                future ? 'text-muted-foreground/30' : (CELL[key] ?? CELL.unknown),
                                day.date === today && 'ring-1 ring-primary/60',
                                isSelected && 'ring-2 ring-primary shadow-md',
                            )}
                        >
                            {Number(day.date.slice(8))}
                            {!future && <span aria-hidden="true" className={cn('absolute bottom-1 size-1 rounded-full', DOT[key] ?? DOT.unknown)} />}
                        </Button>
                    );
                })}
            </div>
        </div>
    );
}

function AttendanceTab({ child, today, version }: { child: ParentChild; today: string; version: number }) {
    const { t } = useTranslation();
    const currentMonth = today.slice(0, 7);
    const [month, setMonth] = useState(currentMonth);
    const [picked, setPicked] = useState<{ month: string; date: string } | null>(null);
    const { data, error } = useMonth(child.personId, month, version);

    const [year = '', mon = '1'] = month.split('-');
    const present = data ? data.stats.left + data.stats.inside : 0;
    const absent = data?.stats.absent ?? 0;
    const excused = data?.stats.excused ?? 0;
    const percent = data && present + absent > 0 ? Math.round((present / (present + absent)) * 100) : null;

    // Tanlangan kun: bosilgani, bo‘lmasa — joriy oyda bugun.
    const selected = picked?.month === month ? picked.date : month === currentMonth ? today : null;
    const selectedDay = data?.days.find((day) => day.date === selected) ?? null;

    const legend = ['left', 'late', 'absent', 'excused', 'anomaly', 'day_off'] as const;
    const stats = [
        { key: 'present', value: present, dot: 'bg-success' },
        { key: 'absent', value: absent, dot: 'bg-destructive' },
        { key: 'excused', value: excused, dot: 'bg-info' },
    ];

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="outline" size="icon" aria-label={t('parent.prevMonth')} onClick={() => setMonth(shiftMonth(month, -1))}>
                    <ChevronLeft aria-hidden="true" />
                </Button>
                <p className="font-heading text-base font-bold">
                    {monthName(Number(mon))} {year}
                </p>
                <Button type="button" variant="outline" size="icon" aria-label={t('parent.nextMonth')} disabled={month >= currentMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
                    <ChevronRight aria-hidden="true" />
                </Button>
            </div>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {!data && !error && <div className="h-72 animate-pulse rounded-2xl bg-muted/50" aria-busy="true" />}

            {data && (
                <div className="grid gap-4 md:grid-cols-2 md:items-start">
                    <div className="space-y-4 md:col-start-1 md:row-start-1">
                    <Card className="flex-row items-center gap-4 p-4">
                        <Ring percent={percent} />
                        <div className="min-w-0 flex-1">
                            <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('parent.monthPercent')}</p>
                            <ul className="list-none space-y-1.5">
                                {data.late && data.late.days > 0 && (
                                    <li className="flex items-center justify-between gap-2 text-sm">
                                        <span className="flex items-center gap-2 text-muted-foreground">
                                            <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
                                            {t('parent.stats.late')}
                                        </span>
                                        <span className="shrink-0 font-bold whitespace-nowrap tabular-nums">
                                            {data.late.days} · {t('parent.minutesShort', { minutes: data.late.totalMinutes })}
                                        </span>
                                    </li>
                                )}
                                {stats.map((item) => (
                                    <li key={item.key} className="flex items-center justify-between gap-2 text-sm">
                                        <span className="flex items-center gap-2 text-muted-foreground">
                                            <span aria-hidden="true" className={cn('size-2 rounded-full', item.dot)} />
                                            {t(`parent.stats.${item.key}`)}
                                        </span>
                                        <span className="font-bold tabular-nums">{item.value}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </Card>
                    <p className="-mt-2 px-1 text-[11px] leading-4 text-muted-foreground">{t('parent.percentHint')}</p>
                    </div>
                    <div className="md:col-start-2 md:row-span-2 md:row-start-1">
                    <Card className="gap-3 p-4">
                        <MonthCalendar
                            month={month}
                            days={data.days}
                            today={today}
                            selected={selected}
                            onSelect={(date) => setPicked({ month, date })}
                        />
                        <ul className="flex list-none flex-wrap gap-x-3 gap-y-1 pt-1 text-[11px] text-muted-foreground">
                            {legend.map((key) => (
                                <li key={key} className="flex items-center gap-1.5">
                                    <span aria-hidden="true" className={cn('size-2 rounded-full', DOT[key])} />
                                    {t(`parent.status.${key}`)}
                                </li>
                            ))}
                        </ul>
                    </Card>
                    </div>
                    <div className="md:col-start-1 md:row-start-2">
                    <Card className="gap-2 p-4">
                        {selectedDay ? (
                            <>
                                <p className="text-sm font-semibold">{formatDateLong(selectedDay.date)}</p>
                                <StatusBadge tone={TONE[dayKey(selectedDay.status, selectedDay.date, today)] ?? 'neutral'} className="w-fit">
                                    {t(`parent.status.${dayKey(selectedDay.status, selectedDay.date, today)}`)}
                                </StatusBadge>
                                <TimesLine day={selectedDay} className="text-muted-foreground" />
                                {selectedDay.lateMinutes ? (
                                    <p className="flex items-center gap-1.5 text-sm font-semibold text-[color-mix(in_oklch,var(--warning),var(--foreground)_62%)]">
                                        <Clock aria-hidden="true" className="size-4" />
                                        {t('parent.late', { minutes: selectedDay.lateMinutes })}
                                        {selectedDay.expectedStart && (
                                            <span className="font-normal text-muted-foreground"> · {t('parent.classStart', { time: selectedDay.expectedStart })}</span>
                                        )}
                                    </p>
                                ) : null}
                                {(selectedDay.hasInPhoto || selectedDay.hasOutPhoto) && (
                                    <div className="grid grid-cols-2 gap-3 pt-1">
                                        {selectedDay.hasInPhoto && (
                                            <figure className="space-y-1">
                                                <EventPhoto
                                                    personId={child.personId}
                                                    date={selectedDay.date}
                                                    direction="in"
                                                    label={t('parent.arrived', { time: formatTime(selectedDay.firstInTime ?? '') })}
                                                />
                                                <figcaption className="text-center text-xs text-muted-foreground tabular-nums">
                                                    {t('parent.arrived', { time: formatTime(selectedDay.firstInTime ?? '') })}
                                                </figcaption>
                                            </figure>
                                        )}
                                        {selectedDay.hasOutPhoto && (
                                            <figure className="space-y-1">
                                                <EventPhoto
                                                    personId={child.personId}
                                                    date={selectedDay.date}
                                                    direction="out"
                                                    label={t('parent.left', { time: formatTime(selectedDay.lastOutTime ?? '') })}
                                                />
                                                <figcaption className="text-center text-xs text-muted-foreground tabular-nums">
                                                    {t('parent.left', { time: formatTime(selectedDay.lastOutTime ?? '') })}
                                                </figcaption>
                                            </figure>
                                        )}
                                    </div>
                                )}
                                {selectedDay.excuse && (
                                    <p className="text-sm text-muted-foreground">
                                        {t(`parent.reasons.${selectedDay.excuse.reason}`, { defaultValue: selectedDay.excuse.reason })}
                                    </p>
                                )}
                            </>
                        ) : (
                            <p className="text-sm text-muted-foreground">{t('parent.selectDay')}</p>
                        )}
                    </Card>
                    </div>
                </div>
            )}
        </div>
    );
}

/** Xato ekrani: sabab, qayta urinish va (ulanmagan bo‘lsa) botga qaytish. */
function ErrorScreen({ kind, onRetry }: { kind: 'notLinked' | 'openInTelegram' | 'failed'; onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <main className="paper mx-auto grid min-h-svh w-full max-w-md place-items-center p-6 text-center text-foreground md:max-w-3xl lg:max-w-5xl">
            <div className="space-y-4">
                <TriangleAlert aria-hidden="true" className="mx-auto size-8 text-warning" />
                <p className="text-sm leading-6 text-muted-foreground">{t(`parent.${kind}`)}</p>
                <div className="flex flex-col gap-2">
                    {kind === 'failed' && <Button onClick={onRetry}>{t('parent.retry')}</Button>}
                    {kind === 'notLinked' && telegramApp()?.close && (
                        <Button onClick={() => telegramApp()?.close?.()}>{t('parent.openBot')}</Button>
                    )}
                </div>
            </div>
        </main>
    );
}

/** Telegram Mini App: ota-ona uchun farzandining davomati va tarixi. */
export function ParentApp() {
    const { t } = useTranslation();
    const [me, setMe] = useState<ParentMe | null>(null);
    const [error, setError] = useState<{ status: number; message: string } | null>(null);
    const [childId, setChildId] = useState<number | null>(null);
    // Botdagi xabar tugmasi `?tab=settings` bilan ochadi (obuna va to‘lov shu sahifada).
    const [tab, setTab] = useState<TabKey>(() => (new URLSearchParams(window.location.search).get('tab') === 'settings' ? 'settings' : 'attendance'));
    const [todayData, setTodayData] = useState<ParentToday | null>(null);
    const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
    const [version, setVersion] = useState(0);
    const [refreshing, setRefreshing] = useState(false);
    const [attempt, setAttempt] = useState(0);
    // Qo‘shish oqimi faqat bo‘sh holatdagi tugma orqali ochiladi; pastki menyu bosilganda bekor bo‘ladi.
    const [startAdding, setStartAdding] = useState(false);

    const apply = useCallback((next: ParentMe) => {
        setMe(next);
        setChildId((current) => (next.children.some((item) => item.personId === current) ? current : (next.children[0]?.personId ?? null)));
        if (next.language && i18n.resolvedLanguage !== next.language) void i18n.changeLanguage(next.language);
    }, []);

    useEffect(() => {
        let active = true;
        void (async () => {
            const app = await loadTelegram();
            if (!active) return;
            if (!app || !app.initData) {
                setError({ status: 0, message: '' });
                return;
            }
            app.ready();
            app.expand?.();
            enterFullscreen(app);
            const applyTheme = () => document.documentElement.classList.toggle('dark', app.colorScheme === 'dark');
            applyTheme();
            // Foydalanuvchi Telegram mavzusini o‘zgartirsa, ilova ham mos tushadi.
            app.onEvent?.('themeChanged', applyTheme);
            try {
                const result = await parentRequest<ParentMe>('/me');
                if (active) apply(result);
            } catch (err: unknown) {
                if (active) setError({ status: err instanceof ParentApiError ? err.status : 0, message: err instanceof Error ? err.message : '' });
            }
        })();
        return () => {
            active = false;
        };
    }, [apply, attempt]);

    /** Bugungi holat (barcha farzandlar). */
    const loadToday = useCallback(async () => {
        try {
            const result = await parentRequest<ParentToday>('/today');
            setTodayData(result);
            setUpdatedAt(new Date());
        } catch {
            // Vaqtinchalik xato: eski ma’lumot ko‘rinib turadi.
        }
    }, []);

    const refresh = useCallback(async () => {
        setRefreshing(true);
        setVersion((value) => value + 1);
        await loadToday();
        setRefreshing(false);
    }, [loadToday]);

    // Ochilganda, har daqiqada (ekran ko‘rinib tursa) va ilovaga qaytganda yangilanadi.
    useEffect(() => {
        if (!me) return;
        const run = () => {
            if (document.visibilityState === 'visible') void loadToday();
        };
        run();
        const timer = window.setInterval(run, 60_000);
        document.addEventListener('visibilitychange', run);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', run);
        };
    }, [me, loadToday]);

    const child = me?.children.find((item) => item.personId === childId) ?? null;

    if (error) {
        const kind = error.status === 403 ? 'notLinked' : error.status === 0 && !telegramApp()?.initData ? 'openInTelegram' : 'failed';
        return (
            <ErrorScreen
                kind={kind}
                onRetry={() => {
                    setError(null);
                    setAttempt((value) => value + 1);
                }}
            />
        );
    }

    if (!me) {
        return (
            <main className="paper mx-auto min-h-svh w-full max-w-md p-4 md:max-w-3xl lg:max-w-5xl" aria-busy="true">
                <div className="h-40 animate-pulse rounded-2xl bg-muted/50" />
            </main>
        );
    }

    const tabs: { key: TabKey; icon: typeof CalendarDays }[] = [
        { key: 'attendance', icon: CalendarDays },
        { key: 'excuses', icon: FileText },
        { key: 'settings', icon: Settings },
    ];
    const todayItem = todayData?.items.find((entry) => entry.personId === childId) ?? null;

    return (
        <div className="paper min-h-svh text-foreground">
            <div aria-hidden="true" className="fixed inset-x-0 top-0 z-20 h-0.5 bg-brand-gradient" />
            <main className="mx-auto w-full max-w-md space-y-4 px-4 pb-28 md:max-w-3xl lg:max-w-5xl" style={{ paddingTop: 'calc(1rem + var(--tg-safe-area-inset-top, 0px) + var(--tg-content-safe-area-inset-top, 0px))' }}>
                {(tab === 'attendance' || tab === 'excuses') && me.children.length > 1 && <ChildPicker children={me.children} value={childId} onChange={setChildId} today={todayData?.items ?? []} />}
                {(tab === 'attendance' || tab === 'excuses') && me.children.length === 0 && (
                    <NoChildren canAdd={Boolean(me.faceLink)} onAdd={() => { setStartAdding(true); setTab('settings'); }} />
                )}
                {child && tab === 'attendance' && <Hero key={child.personId} child={child} today={me.today} item={todayItem} />}
                {tab === 'attendance' && (
                    <div className="-mt-2 flex items-center justify-end gap-2 px-1 text-[11px] text-muted-foreground">
                        {updatedAt && <span className="tabular-nums">{t('parent.updatedAt', { time: updatedAt.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tashkent' }) })}</span>}
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('parent.refresh')} disabled={refreshing} onClick={() => void refresh()}>
                            <RefreshCw aria-hidden="true" className={cn('size-3.5', refreshing && 'animate-spin')} />
                        </Button>
                    </div>
                )}

                <div key={`${tab}:${child?.personId ?? ''}`} className="animate-in fade-in-0 slide-in-from-bottom-2 duration-300">
                    {tab === 'attendance' && child && <AttendanceTab child={child} today={me.today} version={version} />}
                    {tab === 'excuses' && child && <ExcusesTab child={child} today={me.today} />}
                    {tab === 'settings' && <SettingsTab me={me} onChange={apply} startAdding={startAdding} />}
                </div>
            </main>

            <nav aria-label={t('parent.title')} className="fixed inset-x-0 bottom-0 z-20 border-t bg-card/90 pb-[calc(env(safe-area-inset-bottom)+var(--tg-safe-area-inset-bottom,0px))] backdrop-blur">
                <div className="mx-auto flex w-full max-w-md items-stretch justify-around px-2 py-1.5 md:max-w-3xl lg:max-w-5xl">
                    {tabs.map(({ key, icon: Icon }) => {
                        const active = tab === key;
                        return (
                            <Button
                                key={key}
                                type="button"
                                variant="bare"
                                size="auto"
                                aria-current={active ? 'page' : undefined}
                                onClick={() => { setStartAdding(false); setTab(key); }}
                                className="min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-semibold"
                            >
                                <span
                                    className={cn(
                                        'grid h-8 w-14 place-items-center rounded-full transition-colors',
                                        active ? 'bg-brand-gradient text-white shadow-md' : 'text-muted-foreground',
                                    )}
                                >
                                    <Icon aria-hidden="true" className="size-5" />
                                </span>
                                <span className={cn('max-w-full truncate', active ? 'text-foreground' : 'text-muted-foreground')}>{t(`parent.tabs.${key}`)}</span>
                            </Button>
                        );
                    })}
                </div>
            </nav>
        </div>
    );
}
