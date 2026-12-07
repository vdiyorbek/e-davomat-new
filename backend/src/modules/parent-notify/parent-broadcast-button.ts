import { BadRequestException } from '@nestjs/common';

import { PARENT_LANGUAGES, type ParentLanguage } from './parent-texts';
import { str } from './str';

/**
 * E’lon bilan birga chiqadigan tugma (inline_keyboard).
 * CABINET — ota-onalar kabineti (Mini App); URL — faqat https havola.
 * Tugma matni tilga qarab yuboriladi; yo‘q tilda o‘zbekcha matn ishlatiladi.
 */
export type BroadcastButtonKind = 'CABINET' | 'URL';

export interface BroadcastButton {
  kind: BroadcastButtonKind;
  url?: string;
  labels: Partial<Record<ParentLanguage, string>>;
}

const MAX_LABEL = 40;
const MAX_URL = 300;

export function parseButton(raw: unknown): BroadcastButton | null {
  if (raw === '') return null;
  const value = typeof raw === 'string' ? parseJson(raw) : raw;
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'object')
    throw new BadRequestException('Tugma ma’lumoti noto‘g‘ri');
  const input = value as Record<string, unknown>;
  const kind = input.kind;
  if (kind !== 'CABINET' && kind !== 'URL')
    throw new BadRequestException('Tugma turi noto‘g‘ri');

  let url: string | undefined;
  if (kind === 'URL') {
    url = str(input.url ?? '').trim();
    if (!isHttps(url) || url.length > MAX_URL)
      throw new BadRequestException(
        'Tugma havolasi https:// bilan boshlanishi kerak',
      );
  }

  const labels: Partial<Record<ParentLanguage, string>> = {};
  const rawLabels = (input.labels ?? {}) as Record<string, unknown>;
  for (const language of PARENT_LANGUAGES) {
    const label = str(rawLabels[language] ?? '').trim();
    if (!label) continue;
    if (label.length > MAX_LABEL)
      throw new BadRequestException(
        `Tugma matni ${MAX_LABEL} belgidan oshmasligi kerak`,
      );
    labels[language] = label;
  }
  if (!labels.uz)
    throw new BadRequestException('Tugma uchun o‘zbekcha matn majburiy');
  return { kind, url, labels };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new BadRequestException('Tugma ma’lumoti noto‘g‘ri');
  }
}

function isHttps(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Telegram reply_markup: ushbu ota-onaning tiliga mos tugma. */
export function buttonMarkup(
  button: BroadcastButton | null,
  language: ParentLanguage,
  cabinetUrl: string,
): Record<string, unknown> | undefined {
  if (!button) return undefined;
  const text = button.labels[language] ?? button.labels.uz ?? '';
  if (!text) return undefined;
  const target =
    button.kind === 'CABINET'
      ? { web_app: { url: cabinetUrl } }
      : { url: button.url ?? '' };
  return { inline_keyboard: [[{ text, ...target }]] };
}
