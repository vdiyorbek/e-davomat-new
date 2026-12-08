import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';

import { parseButton, type BroadcastButton } from './parent-broadcast-button';
import {
  BROADCAST_TYPES,
  isBroadcastType,
  type BroadcastTexts,
} from './parent-broadcast-texts';
import { cleanTexts, parseProtect } from './parent-broadcast.service';
import { PARENT_LANGUAGES } from './parent-texts';
import { str } from './str';

type Row = Record<string, unknown>;

export const MAX_TEMPLATE_NAME = 80;
export const MAX_TEMPLATES = 100;

export interface BroadcastTemplate {
  id: number;
  name: string;
  type: string;
  texts: BroadcastTexts;
  button: BroadcastButton | null;
  protectContent: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

function cleanName(raw: unknown): string {
  const name = str(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name)
    throw new BadRequestException('Shablon nomi bo‘sh bo‘lmasligi kerak');
  if (name.length > MAX_TEMPLATE_NAME)
    throw new BadRequestException(
      `Shablon nomi ${MAX_TEMPLATE_NAME} belgidan oshmasligi kerak`,
    );
  return name;
}

const json = <T>(value: unknown): T =>
  (typeof value === 'string' ? JSON.parse(value) : value) as T;

function isDuplicate(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string } | undefined)?.code ===
      'ER_DUP_ENTRY'
  );
}

/**
 * E’lon shablonlari (faqat bosh administrator). Shablonda matn, xabar turi, tugma va forward taqiqi saqlanadi;
 * kimga yuborilishi va biriktirilgan fayl saqlanmaydi — ular har bir yuborishda qayta tanlanadi.
 */
@Injectable()
export class ParentBroadcastTemplatesService {
  constructor(private readonly dataSource: DataSource) {}

  private toTemplate(row: Row): BroadcastTemplate {
    return {
      id: Number(row.id),
      name: str(row.name),
      type: str(row.type),
      texts: json<BroadcastTexts>(row.texts),
      button: row.button ? json<BroadcastButton>(row.button) : null,
      protectContent: Number(row.protectContent) === 1,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Ro‘yxat: qisqa ma’lumot (to‘liq matn `get` orqali olinadi). */
  async list() {
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, name, type, texts, button, protectContent, createdAt, updatedAt
         FROM parent_broadcast_templates ORDER BY name ASC LIMIT ${MAX_TEMPLATES}`,
    );
    return rows.map((row) => {
      const template = this.toTemplate(row);
      return {
        id: template.id,
        name: template.name,
        type: template.type,
        // MySQL JSON kalitlarni qayta tartiblaydi: tillar doim bir xil (interfeys) tartibda qaytariladi.
        languages: PARENT_LANGUAGES.filter((code) =>
          Boolean(template.texts[code]?.body),
        ),
        preview: (template.texts.uz?.body ?? '').slice(0, 120),
        hasButton: template.button !== null,
        protectContent: template.protectContent,
        updatedAt: template.updatedAt,
      };
    });
  }

  async get(id: number): Promise<BroadcastTemplate> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT * FROM parent_broadcast_templates WHERE id = ?',
      [id],
    );
    if (!row) throw new NotFoundException('Shablon topilmadi');
    return this.toTemplate(row);
  }

  private parse(raw: {
    type?: unknown;
    texts?: unknown;
    button?: unknown;
    protectContent?: unknown;
  }) {
    if (!isBroadcastType(raw.type))
      throw new BadRequestException(
        `Xabar turi noto‘g‘ri (${BROADCAST_TYPES.join(', ')})`,
      );
    return {
      type: raw.type,
      texts: cleanTexts(raw.texts),
      button: parseButton(raw.button),
      protect: parseProtect(raw.protectContent),
    };
  }

  async create(
    userId: number,
    raw: {
      name?: unknown;
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
    },
  ): Promise<BroadcastTemplate> {
    const name = cleanName(raw.name);
    const content = this.parse(raw);
    const [count]: Row[] = await this.dataSource.query(
      'SELECT COUNT(*) AS total FROM parent_broadcast_templates',
    );
    if (Number(count?.total ?? 0) >= MAX_TEMPLATES)
      throw new BadRequestException(
        `Shablonlar soni ${MAX_TEMPLATES} tadan oshmasligi kerak. Keraksizlarini o‘chiring.`,
      );
    try {
      const result = await this.dataSource.query<{ insertId: number }>(
        `INSERT INTO parent_broadcast_templates (name, type, texts, button, protectContent, createdByUserId)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          name,
          content.type,
          JSON.stringify(content.texts),
          content.button ? JSON.stringify(content.button) : null,
          content.protect ? 1 : 0,
          userId,
        ],
      );
      return await this.get(Number(result.insertId));
    } catch (error) {
      if (isDuplicate(error))
        throw new ConflictException('Bunday nomli shablon allaqachon bor');
      throw error;
    }
  }

  /** Shablonni to‘liq almashtiradi (nom berilmasa — eski nom qoladi). */
  async update(
    id: number,
    raw: {
      name?: unknown;
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
    },
  ): Promise<BroadcastTemplate> {
    const current = await this.get(id);
    const name =
      raw.name === undefined || raw.name === null
        ? current.name
        : cleanName(raw.name);
    const content = this.parse(raw);
    try {
      await this.dataSource.query(
        `UPDATE parent_broadcast_templates
            SET name = ?, type = ?, texts = ?, button = ?, protectContent = ?, updatedAt = UTC_TIMESTAMP(3)
          WHERE id = ?`,
        [
          name,
          content.type,
          JSON.stringify(content.texts),
          content.button ? JSON.stringify(content.button) : null,
          content.protect ? 1 : 0,
          id,
        ],
      );
    } catch (error) {
      if (isDuplicate(error))
        throw new ConflictException('Bunday nomli shablon allaqachon bor');
      throw error;
    }
    return this.get(id);
  }

  async remove(id: number): Promise<{ id: number }> {
    const result = await this.dataSource.query<{ affectedRows: number }>(
      'DELETE FROM parent_broadcast_templates WHERE id = ?',
      [id],
    );
    if (Number(result.affectedRows ?? 0) === 0)
      throw new NotFoundException('Shablon topilmadi');
    return { id };
  }
}
