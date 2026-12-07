import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Resvg } from '@resvg/resvg-js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ParentApiService } from './parent-api.service';
import { CARD_TEXTS } from './parent-card-texts';
import { niceName } from './parent-texts';
import type { ParentLanguage } from './parent-texts';
import type { ParentLink } from './telegram-init-data.guard';

const WIDTH = 900;
const PAD = 36;
const GAP = 8;
const CELL_H = 86;
const COLUMNS = 7;

const LOCALES: Record<ParentLanguage, string> = {
  uz: 'uz',
  'uz-Cyrl': 'uz-Cyrl',
  ru: 'ru',
  en: 'en',
  kk: 'kk',
  ky: 'ky',
  tg: 'tg',
};

interface Palette {
  fill: string;
  text: string;
}

const PRESENT: Palette = { fill: '#dcfce7', text: '#166534' };
const ABSENT: Palette = { fill: '#fee2e2', text: '#991b1b' };
const EXCUSED: Palette = { fill: '#dbeafe', text: '#1e40af' };
const ANOMALY: Palette = { fill: '#fef3c7', text: '#92400e' };
const DAY_OFF: Palette = { fill: '#f1f5f9', text: '#64748b' };

function paletteOf(status: string): Palette | null {
  if (status === 'left' || status === 'inside') return PRESENT;
  if (status === 'absent') return ABSENT;
  if (status === 'excused') return EXCUSED;
  if (status === 'anomaly') return ANOMALY;
  if (status === 'day_off') return DAY_OFF;
  return null;
}

const xml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function fontDir(): string {
  const candidates = [
    join(__dirname, '..', '..', '..', 'assets', 'fonts'),
    join(process.cwd(), 'assets', 'fonts'),
  ];
  return candidates.find((dir) => existsSync(dir)) ?? candidates[0];
}

function intl(
  language: ParentLanguage,
  options: Intl.DateTimeFormatOptions,
  date: Date,
): string {
  try {
    return new Intl.DateTimeFormat(LOCALES[language], {
      timeZone: 'UTC',
      ...options,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('uz', {
      timeZone: 'UTC',
      ...options,
    }).format(date);
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

function timeOf(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tashkent',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

interface ShiftWindow {
  from: string;
  to: string | null;
  start: string;
  end: string;
}

const minutesOf = (time: string): number => {
  const [h = '0', m = '0'] = time.split(':');
  return Number(h) * 60 + Number(m);
};

/** Smena tugashidan shuncha daqiqa oldin chiqish — «erta chiqdi». */
const EARLY_LEAVE_MINUTES = 20;

export interface AttendanceCard {
  png: Buffer;
  month: string;
  percent: number | null;
  /** «Familiya Ism» (HTML uchun xavfsizlantirilmagan). */
  name: string;
  monthLabel: string;
}

/** Davomat kartochkasi: oylik kalendar rasmi (PNG). Telegram chatida ko‘rsatish uchun. */
@Injectable()
export class ParentCardService {
  constructor(
    private readonly api: ParentApiService,
    private readonly dataSource: DataSource,
  ) {}

  /** Farzand sinfining shu oydagi smenalari (1- yoki 2-smena) va maktabning kechikish chegarasi. */
  private async shifts(
    personId: number,
    month: string,
    lastDay: string,
  ): Promise<{ threshold: number; list: ShiftWindow[] }> {
    const [membership]: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT m.classId, sc.lateThresholdMinutes FROM school_memberships m
         JOIN schools sc ON sc.id = m.schoolId
        WHERE m.personId = ? AND m.type = 'STUDENT' AND m.startDate <= ?
          AND (m.endDate IS NULL OR m.endDate > ?)
        ORDER BY m.startDate DESC LIMIT 1`,
      [personId, lastDay, `${month}-01`],
    );
    const threshold = Number(membership?.lateThresholdMinutes ?? 5);
    const classId = Number(membership?.classId ?? 0);
    if (!classId) return { threshold, list: [] };
    const rows: Record<string, unknown>[] = await this.dataSource.query(
      `SELECT DATE_FORMAT(cs.startDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(cs.endDate, '%Y-%m-%d') AS toDate,
              TIME_FORMAT(st.startTime, '%H:%i') AS startTime, TIME_FORMAT(st.endTime, '%H:%i') AS endTime
         FROM school_class_shifts cs JOIN school_shifts st ON st.id = cs.shiftId
        WHERE cs.classId = ? AND cs.startDate <= ? AND (cs.endDate IS NULL OR cs.endDate >= ?)`,
      [classId, lastDay, `${month}-01`],
    );
    return {
      threshold,
      list: rows.map((row) => ({
        from: typeof row.fromDate === 'string' ? row.fromDate : '',
        to: typeof row.toDate === 'string' ? row.toDate : null,
        start: String(row.startTime),
        end: String(row.endTime),
      })),
    };
  }

  async render(
    link: ParentLink,
    personId: number,
    month: string | undefined,
    language: ParentLanguage,
    today: string,
  ): Promise<AttendanceCard> {
    const data = await this.api.monthAttendance(link, personId, month);
    const text = CARD_TEXTS[language];
    const [yearText = '2026', monthText = '1'] = data.month.split('-');
    const first = new Date(
      Date.UTC(Number(yearText), Number(monthText) - 1, 1),
    );
    const daysInMonth = new Date(
      Date.UTC(Number(yearText), Number(monthText), 0),
    ).getUTCDate();
    const monthLabel = `${capitalize(intl(language, { month: 'long' }, first))} ${yearText}`;
    const offset = (first.getUTCDay() + 6) % 7; // dushanba — 0
    const rows = Math.ceil((offset + daysInMonth) / COLUMNS);

    const present = data.stats.left + data.stats.inside;
    const absent = data.stats.absent;
    const excused = data.stats.excused;
    const percent =
      present + absent > 0
        ? Math.round((present / (present + absent)) * 100)
        : null;

    const byDate = new Map(data.days.map((day) => [day.date, day]));
    const shifts = await this.shifts(
      personId,
      data.month,
      `${data.month}-${String(daysInMonth).padStart(2, '0')}`,
    );
    const name = niceName(`${data.child.lastName} ${data.child.firstName}`);
    const cell = (WIDTH - PAD * 2 - GAP * (COLUMNS - 1)) / COLUMNS;
    const gridTop = 402;
    const gridHeight = rows * (CELL_H + GAP) - GAP;
    const legendTop = gridTop + gridHeight + 34;
    const height = legendTop + 120;

    const nameSize = name.length * 0.62 * 38 > WIDTH - PAD * 2 - 260 ? 28 : 38;
    const subtitle = [data.child.schoolName, data.child.className]
      .filter(Boolean)
      .join(' · ');
    const subtitleShort =
      subtitle.length > 52 ? `${subtitle.slice(0, 50)}…` : subtitle;

    const parts: string[] = [];
    parts.push(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="DejaVu Sans">`,
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f6bff"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>`,
      `<rect width="${WIDTH}" height="${height}" fill="#f8fafc"/>`,
      `<rect width="${WIDTH}" height="160" fill="url(#g)"/>`,
      `<text x="${PAD}" y="74" font-size="${nameSize}" font-weight="700" fill="#ffffff">${xml(name)}</text>`,
      `<text x="${PAD}" y="116" font-size="22" fill="#e0e7ff">${xml(subtitleShort)}</text>`,
      `<text x="${WIDTH - PAD}" y="74" font-size="30" font-weight="700" fill="#ffffff" text-anchor="end">${xml(monthLabel)}</text>`,
      `<text x="${WIDTH - PAD}" y="116" font-size="20" fill="#e0e7ff" text-anchor="end">E-davomat · ${xml(text.title)}</text>`,
    );

    // Ko‘rsatkichlar: foiz + keldi / kelmadi / sababli
    parts.push(
      `<rect x="${PAD}" y="188" width="${WIDTH - PAD * 2}" height="132" rx="22" fill="#ffffff" stroke="#e2e8f0"/>`,
      `<text x="${PAD + 28}" y="268" font-size="${percent === 100 ? 60 : 68}" font-weight="700" fill="#0f172a">${percent === null ? '—' : `${percent}%`}</text>`,
      `<text x="${PAD + 28}" y="302" font-size="20" fill="#64748b">${xml(text.monthPercent)}</text>`,
    );
    const metrics: [string, number, Palette][] = [
      [text.present, present, PRESENT],
      [text.absent, absent, ABSENT],
      [text.excused, excused, EXCUSED],
    ];
    metrics.forEach(([label, value, palette], index) => {
      const x = 352 + index * 166;
      parts.push(
        `<rect x="${x}" y="212" width="156" height="84" rx="16" fill="${palette.fill}"/>`,
        `<text x="${x + 78}" y="258" font-size="38" font-weight="700" fill="${palette.text}" text-anchor="middle">${value}</text>`,
        `<text x="${x + 78}" y="284" font-size="17" fill="${palette.text}" text-anchor="middle">${xml(label.length > 14 ? `${label.slice(0, 13)}…` : label)}</text>`,
      );
    });

    // Hafta kunlari (2024-01-01 — dushanba)
    for (let column = 0; column < COLUMNS; column++) {
      const weekday = capitalize(
        intl(
          language,
          { weekday: 'short' },
          new Date(Date.UTC(2024, 0, 1 + column)),
        ),
      );
      parts.push(
        `<text x="${PAD + column * (cell + GAP) + cell / 2}" y="${gridTop - 14}" font-size="19" font-weight="700" fill="#64748b" text-anchor="middle">${xml(weekday.slice(0, 3))}</text>`,
      );
    }

    // Kunlar
    for (let day = 1; day <= daysInMonth; day++) {
      const index = offset + day - 1;
      const column = index % COLUMNS;
      const row = Math.floor(index / COLUMNS);
      const x = PAD + column * (cell + GAP);
      const y = gridTop + row * (CELL_H + GAP);
      const date = `${data.month}-${String(day).padStart(2, '0')}`;
      const item = byDate.get(date);
      const palette = item ? paletteOf(item.status) : null;
      const isToday = date === today;
      parts.push(
        `<rect x="${x}" y="${y}" width="${cell}" height="${CELL_H}" rx="14" fill="${palette?.fill ?? '#ffffff'}" stroke="${isToday ? '#4f6bff' : palette ? palette.fill : '#e2e8f0'}" stroke-width="${isToday ? 3 : 1.5}"/>`,
        `<text x="${x + 14}" y="${y + 34}" font-size="24" font-weight="700" fill="${palette?.text ?? '#94a3b8'}">${day}</text>`,
      );
      if (item && (item.status === 'left' || item.status === 'inside')) {
        const arrive = timeOf(item.firstInTime);
        const leave = timeOf(item.lastOutTime);
        const shift = shifts.list.find(
          (window) =>
            window.from <= date && (window.to === null || window.to >= date),
        );
        const late =
          shift !== undefined &&
          arrive !== '' &&
          minutesOf(arrive) - minutesOf(shift.start) > shifts.threshold;
        const early =
          shift !== undefined &&
          leave !== '' &&
          minutesOf(leave) < minutesOf(shift.end) - EARLY_LEAVE_MINUTES;
        if (arrive) {
          const arriveColor = late ? '#b45309' : PRESENT.text;
          const leaveColor = early ? '#b91c1c' : PRESENT.text;
          // Kelgan vaqt (kechiksa — to‘q sariq) va, bo‘lsa, ketgan vaqt (erta ketsa — qizil).
          parts.push(
            `<text x="${x + 14}" y="${y + (leave ? 56 : CELL_H - 16)}" font-size="${leave ? 17 : 19}" fill="${arriveColor}" font-weight="${late ? 700 : 400}">${arrive}</text>`,
          );
          if (leave)
            parts.push(
              `<text x="${x + 14}" y="${y + 77}" font-size="17" fill="${leaveColor}" font-weight="${early ? 700 : 400}">→ ${leave}</text>`,
            );
        }
      }
    }

    // Izoh
    const legend: [string, Palette][] = [
      [text.present, PRESENT],
      [text.absent, ABSENT],
      [text.excused, EXCUSED],
      [text.anomaly, ANOMALY],
      [text.dayOff, DAY_OFF],
      [text.late, { fill: '#ffffff', text: '#b45309' }],
      [text.early, { fill: '#ffffff', text: '#b91c1c' }],
    ];
    let lx = PAD;
    let ly = legendTop;
    for (const [label, palette] of legend) {
      const width = 38 + label.length * 11.5;
      if (lx + width > WIDTH - PAD) {
        lx = PAD;
        ly += 36;
      }
      parts.push(
        `<rect x="${lx}" y="${ly - 16}" width="20" height="20" rx="6" fill="${palette.fill}" stroke="${palette.text}" stroke-width="1.5"/>`,
        `<text x="${lx + 30}" y="${ly}" font-size="18" fill="#475569">${xml(label)}</text>`,
      );
      lx += width + 16;
    }
    parts.push('</svg>');

    const dir = fontDir();
    const resvg = new Resvg(parts.join(''), {
      fitTo: { mode: 'width', value: WIDTH },
      background: '#f8fafc',
      font: {
        fontFiles: [
          join(dir, 'DejaVuSans.ttf'),
          join(dir, 'DejaVuSans-Bold.ttf'),
        ],
        loadSystemFonts: false,
        defaultFontFamily: 'DejaVu Sans',
      },
    });
    return {
      png: resvg.render().asPng(),
      month: data.month,
      percent,
      name,
      monthLabel,
    };
  }
}
