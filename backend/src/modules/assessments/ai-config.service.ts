import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import axios from 'axios';
import { DataSource } from 'typeorm';

import { TerminalCryptoService } from '../terminals/terminal-crypto.service';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const API_BASE = 'https://generativelanguage.googleapis.com';

interface Row {
  apiKeyEnc: string | null;
  model: string | null;
}

/**
 * AI (Gemini) sozlamalari: kalit bazada shifrlangan, .env — zaxira.
 * Kalit brauzerga hech qachon qaytarilmaydi (faqat oxirgi 4 belgi).
 */
@Injectable()
export class AiConfigService implements OnModuleInit {
  private readonly logger = new Logger(AiConfigService.name);
  private stored = { apiKey: '', model: '' };

  constructor(
    private readonly dataSource: DataSource,
    private readonly crypto: TerminalCryptoService,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.reload();
  }

  /** Bir nechta nusxa ishlasa ham o‘zgarish 1 daqiqada hammasiga yetadi. */
  @Cron('0 * * * * *')
  async reload(): Promise<void> {
    try {
      const [row] = await this.dataSource.query<Row[]>(
        'SELECT apiKeyEnc, model FROM ai_config WHERE id = 1',
      );
      this.stored = {
        apiKey: row?.apiKeyEnc ? this.crypto.decrypt(row.apiKeyEnc) : '',
        model: row?.model ?? '',
      };
    } catch (error) {
      this.logger.warn(
        `AI sozlamasini o‘qib bo‘lmadi: ${(error as Error).message}`,
      );
    }
  }

  /** Amaldagi kalit: bazadagi, bo‘lmasa .env dagi. */
  apiKey(): string {
    return (
      this.stored.apiKey ||
      (this.config.get<string>('GEMINI_API_KEY') ?? '')
    ).trim();
  }

  model(): string {
    return (
      this.stored.model ||
      this.config.get<string>('GEMINI_MODEL') ||
      DEFAULT_GEMINI_MODEL
    ).trim();
  }

  view() {
    const envKey = (this.config.get<string>('GEMINI_API_KEY') ?? '').trim();
    const key = this.apiKey();
    const envModel = this.config.get<string>('GEMINI_MODEL') || '';
    return {
      key: {
        set: key !== '',
        source: this.stored.apiKey ? 'db' : envKey ? 'env' : null,
        hint: key ? `…${key.slice(-4)}` : null,
      },
      model: this.model(),
      modelSource: this.stored.model ? 'db' : envModel ? 'env' : 'default',
      defaultModel: DEFAULT_GEMINI_MODEL,
    };
  }

  /** Kalitni Gemini'da tekshiradi: true — ishlaydi, false — tarmoq muammosi (aniqlab bo‘lmadi). Yaroqsiz bo‘lsa xato. */
  private async verify(apiKey: string): Promise<boolean> {
    try {
      const response = await axios.get(`${API_BASE}/v1beta/models`, {
        params: { pageSize: 1 },
        headers: { 'x-goog-api-key': apiKey },
        timeout: 10_000,
        validateStatus: () => true,
      });
      if ([400, 401, 403].includes(response.status)) {
        throw new BadRequestException(
          'Kalit tekshiruvdan o‘tmadi: Gemini uni qabul qilmadi',
        );
      }
      return response.status < 500;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      return false;
    }
  }

  async save(body: { apiKey?: unknown; model?: unknown }, userId: number) {
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const modelRaw =
      typeof body.model === 'string' ? body.model.trim() : undefined;

    if (apiKey && !/^[A-Za-z0-9_.-]{20,200}$/.test(apiKey)) {
      throw new BadRequestException('Kalit formati noto‘g‘ri');
    }
    if (modelRaw && !/^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/.test(modelRaw)) {
      throw new BadRequestException('Model nomi noto‘g‘ri');
    }
    if (!apiKey && modelRaw === undefined) {
      throw new BadRequestException('O‘zgartirish uchun maydon yuboring');
    }

    const verified = apiKey ? await this.verify(apiKey) : null;

    await this.dataSource.query(
      `INSERT INTO ai_config (id, apiKeyEnc, model, updatedById)
       VALUES (1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         apiKeyEnc = COALESCE(VALUES(apiKeyEnc), apiKeyEnc),
         model = ${modelRaw === undefined ? 'model' : 'VALUES(model)'},
         updatedById = VALUES(updatedById)`,
      [
        apiKey ? this.crypto.encrypt(apiKey) : null,
        modelRaw === undefined ? null : modelRaw || null,
        userId,
      ],
    );
    await this.reload();
    this.logger.log(
      `AI sozlamasi yangilandi (kalit: ${apiKey ? 'ha' : 'yo‘q'}, model: ${modelRaw === undefined ? 'o‘zgarmadi' : modelRaw || 'standart'}, foydalanuvchi ${userId})`,
    );
    return { ...this.view(), verified };
  }

  /** Bazadagi kalitni o‘chiradi (so‘ng .env qiymati ishlatiladi). */
  async clearKey(userId: number) {
    await this.dataSource.query(
      'UPDATE ai_config SET apiKeyEnc = NULL, updatedById = ? WHERE id = 1',
      [userId],
    );
    await this.reload();
    return this.view();
  }
}
