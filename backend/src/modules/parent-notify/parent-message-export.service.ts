import { BadRequestException, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { Writable } from 'node:stream';
import { DataSource } from 'typeorm';

import { ParentSenderService } from './parent-sender.service';
import { buildMessageFilter, MESSAGE_FROM } from './parent-message-filter';
import type { MessageFilterInput } from './parent-message-filter';
import { str } from './str';

type Row = Record<string, unknown>;

export interface MessageExportOptions {
  onProgress?: (done: number, total: number | null) => void;
  isCancelled?: () => Promise<boolean> | boolean;
}

const BATCH = 1000;
const MAX_ROWS = 300_000;

const KINDS: Record<string, string> = {
  ARRIVED: 'Keldi',
  LEFT: 'Ketdi',
  ABSENT: 'Kelmadi',
  EXCUSE: 'Ariza natijasi',
  BROADCAST: 'E’lon',
};
const STATUSES: Record<string, string> = {
  SENT: 'Yuborildi',
  PENDING: 'Navbatda',
  FAILED: 'Xato',
  SKIPPED: 'O‘tkazib yuborildi',
};

/** Excel formula in’ektsiyasidan himoya (=, +, -, @ bilan boshlanadigan matn). */
function safeText(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

/** Toshkent vaqti: `KK.OO.YYYY SS:DD:SS`. */
function tashkent(value: unknown): string {
  if (!value) return '';
  const date = new Date(value as string | Date);
  if (Number.isNaN(date.getTime())) return '';
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/** Telegram HTML belgilarini olib tashlaydi (Excelda oddiy matn). */
function plain(text: string): string {
  return text
    .replace(/<\/?(?:b|i|u|code)>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** Ota-onalarga xabarlar jurnalini Excelga yozish (oqim bilan, katta hajm uchun). */
@Injectable()
export class ParentMessageExportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly sender: ParentSenderService,
  ) {}

  /** Filtrlarni tekshiradi, hajmni baholaydi. Juda katta bo‘lsa — rad etadi. */
  async prepare(input: MessageFilterInput) {
    const filter = buildMessageFilter(input);
    const [row]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total ${MESSAGE_FROM} WHERE ${filter.where}`,
      filter.params,
    );
    const total = Number(row?.total ?? 0);
    if (total === 0)
      throw new BadRequestException('Tanlangan filtr bo‘yicha xabar yo‘q');
    if (total > MAX_ROWS) {
      throw new BadRequestException(
        `Juda ko‘p xabar (${total}). Sana oralig‘ini yoki filtrni toraytiring (eng ko‘pi ${MAX_ROWS}).`,
      );
    }
    return { filter, total };
  }

  async write(
    stream: Writable,
    input: MessageFilterInput,
    options: MessageExportOptions = {},
  ): Promise<void> {
    const { filter, total } = await this.prepare(input);
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream,
      useStyles: true,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet('Xabarlar', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    sheet.columns = [
      { header: '№', key: 'number', width: 8 },
      { header: 'ID', key: 'id', width: 10 },
      { header: 'Yuborilgan vaqt', key: 'sentAt', width: 21 },
      { header: 'Navbatga qo‘yilgan', key: 'createdAt', width: 21 },
      { header: 'Rejalashtirilgan', key: 'scheduledAt', width: 21 },
      { header: 'Kechikish (soniya)', key: 'delay', width: 16 },
      { header: 'O‘quvchi', key: 'student', width: 34 },
      { header: 'Maktab · sinf', key: 'place', width: 30 },
      { header: 'Ota-ona telefoni', key: 'phone', width: 19 },
      { header: 'Telegram ID', key: 'telegramId', width: 16 },
      { header: 'Til', key: 'language', width: 6 },
      { header: 'Turi', key: 'kind', width: 15 },
      { header: 'Holat', key: 'status', width: 18 },
      { header: 'Urinishlar', key: 'attempts', width: 11 },
      { header: 'Rasm bilan', key: 'photo', width: 12 },
      { header: 'Matn', key: 'text', width: 70 },
      { header: 'Xato', key: 'error', width: 40 },
    ];
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.commit();

    let number = 0;
    let lastId: string | null = null;
    for (;;) {
      if (options.isCancelled && (await options.isCancelled())) return;
      const rows: Row[] = await this.dataSource.query(
        `SELECT m.id, m.kind, m.status, m.attempts, m.error, m.createdAt, m.sendAfter, m.sentAt,
                m.payload, m.sentText, m.withPhoto, l.phoneKey, l.language, l.telegramUserId,
                p.lastName, p.firstName,
                (SELECT CONCAT(s.name, IFNULL(CONCAT(' · ', c.name), ''))
                   FROM school_memberships sm JOIN schools s ON s.id = sm.schoolId
                   LEFT JOIN school_classes c ON c.id = sm.classId
                  WHERE sm.personId = m.personId AND sm.type = 'STUDENT'
                  ORDER BY sm.startDate DESC LIMIT 1) AS place
           ${MESSAGE_FROM}
          WHERE ${filter.where} ${lastId ? 'AND m.id < ?' : ''}
          ORDER BY m.id DESC LIMIT ${BATCH}`,
        lastId ? [...filter.params, lastId] : filter.params,
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        const payload =
          typeof row.payload === 'string'
            ? (JSON.parse(row.payload) as Record<string, unknown>)
            : ((row.payload as Record<string, unknown> | null) ?? {});
        const kind = str(row.kind);
        const text =
          typeof row.sentText === 'string' && row.sentText !== ''
            ? row.sentText
            : kind === 'BROADCAST'
              ? ''
              : this.sender.previewText(
                  kind,
                  str(row.language ?? 'uz'),
                  payload,
                );
        const key = str(row.phoneKey ?? '');
        const sent = row.sentAt ? new Date(row.sentAt as string) : null;
        const created = new Date(row.createdAt as string);
        const scheduled = new Date(row.sendAfter as string);
        const base =
          scheduled.getTime() > created.getTime() ? scheduled : created;
        sheet
          .addRow({
            number: ++number,
            id: Number(row.id),
            sentAt: tashkent(row.sentAt),
            createdAt: tashkent(row.createdAt),
            scheduledAt: tashkent(row.sendAfter),
            delay: sent
              ? Math.max(
                  0,
                  Math.round((sent.getTime() - base.getTime()) / 1000),
                )
              : '',
            student: safeText(
              `${str(row.lastName ?? '')} ${str(row.firstName ?? '')}`.trim(),
            ),
            place: safeText(str(row.place ?? '')),
            phone:
              key.length === 9
                ? `+998 ${key.slice(0, 2)} ${key.slice(2, 5)} ${key.slice(5, 7)} ${key.slice(7)}`
                : '',
            telegramId: str(row.telegramUserId ?? ''),
            language: str(row.language ?? ''),
            kind: KINDS[kind] ?? kind,
            status: STATUSES[str(row.status)] ?? str(row.status),
            attempts: Number(row.attempts),
            photo:
              row.withPhoto === null || row.withPhoto === undefined
                ? ''
                : Number(row.withPhoto) === 2
                  ? 'Turniket rasmi'
                  : Number(row.withPhoto) === 1
                    ? 'Profil rasmi'
                    : 'Yo‘q',
            text: safeText(plain(text)),
            error: safeText(str(row.error ?? '')),
          })
          .commit();
      }
      lastId = str(rows[rows.length - 1]?.id);
      options.onProgress?.(number, total);
      if (rows.length < BATCH) break;
    }
    sheet.commit();
    await workbook.commit();
  }
}
