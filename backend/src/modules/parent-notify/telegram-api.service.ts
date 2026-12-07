import { Injectable, Logger } from '@nestjs/common';
import axios, { isAxiosError } from 'axios';
import http from 'node:http';
import https from 'node:https';

/**
 * Telegram uchun umumiy ulanishlar: har xabarga yangi TLS ulanish ochish o‘rniga mavjudini qayta ishlatadi
 * (parallel yuborishda ko‘p ulanish ochilib, ETIMEDOUT berishi mumkin edi). Ko‘p serverlarda IPv6 yo‘li ishlamaydi
 * va Node avval shuni sinab kutib qoladi, shuning uchun standart IPv4. IPv6 kerak bo‘lsa: TELEGRAM_IP_FAMILY=6 (yoki 0 — avtomatik).
 */
const familyEnv = Number(process.env.TELEGRAM_IP_FAMILY);
const IP_FAMILY = familyEnv === 6 ? 6 : familyEnv === 0 ? undefined : 4;
const agentOptions = {
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 32,
  maxFreeSockets: 8,
  ...(IP_FAMILY ? { family: IP_FAMILY } : {}),
};
const httpsAgent = new https.Agent(agentOptions);
const httpAgent = new http.Agent(agentOptions);

/** Ulanish o‘rnatilmagan (so‘rov Telegramga yetmagan) xatolari: qayta urinish xavfsiz (xabar ikki marta ketmaydi). */
const CONNECT_ERRORS = new Set([
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
}

/** Bazadan o‘qilgan sozlama (TelegramConfigService to‘ldiradi). Bo‘sh maydon bo‘lsa .env ishlatiladi. */
export interface StoredTelegramConfig {
  token: string;
  secret: string;
  publicUrl: string;
}
let stored: StoredTelegramConfig = { token: '', secret: '', publicUrl: '' };

export function setStoredTelegramConfig(value: StoredTelegramConfig): void {
  stored = value;
}

export function telegramConfig() {
  return {
    token: stored.token || (process.env.TELEGRAM_BOT_TOKEN ?? ''),
    secret: stored.secret || (process.env.TELEGRAM_WEBHOOK_SECRET ?? ''),
    apiBase: (
      process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'
    ).replace(/\/$/, ''),
    publicUrl: (
      stored.publicUrl ||
      (process.env.PUBLIC_BASE_URL ?? '')
    ).replace(/\/$/, ''),
  };
}

/** Telegram Bot API (tashqi HTTP). Token bazadan (shifrlangan) yoki .env'dan olinadi va hech qayerga chiqarilmaydi. */
@Injectable()
export class TelegramApiService {
  private readonly logger = new Logger(TelegramApiService.name);

  get configured(): boolean {
    const config = telegramConfig();
    return config.token !== '' && config.secret.length >= 16;
  }

  async call<T = unknown>(
    method: string,
    body: Record<string, unknown> | FormData = {},
    timeoutMs = 10_000,
  ): Promise<T> {
    const { token, apiBase } = telegramConfig();
    if (!token)
      throw new TelegramError('Telegram bot tokeni sozlanmagan', null);
    try {
      type Reply = {
        ok: boolean;
        result: T;
        description?: string;
        error_code?: number;
        parameters?: { retry_after?: number };
      };
      let data: Reply | undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          ({ data } = await axios.post<Reply>(
            `${apiBase}/bot${token}/${method}`,
            body,
            {
              timeout: timeoutMs,
              maxBodyLength: Infinity,
              maxContentLength: Infinity,
              validateStatus: () => true,
              httpsAgent,
              httpAgent,
            },
          ));
          break;
        } catch (error) {
          const code = isAxiosError(error) ? error.code : undefined;
          // Faqat ulanish o‘rnatilmagan holatda (xabar yuborilmagan) 2 marta qayta uriniladi.
          if (attempt >= 3 || !code || !CONNECT_ERRORS.has(code)) throw error;
          await sleep(500 * attempt);
        }
      }
      if (!data?.ok) {
        throw new TelegramError(
          String(data?.description ?? 'Telegram xatosi').slice(0, 200),
          data?.error_code ?? null,
          data?.parameters?.retry_after ?? null,
        );
      }
      return data.result;
    } catch (error) {
      if (error instanceof TelegramError) throw error;
      const message = isAxiosError(error)
        ? (error.code ?? error.message)
        : (error as Error).message;
      this.logger.warn(`Telegram ${method}: ${message}`);
      throw new TelegramError(
        `Telegramga ulanib bo‘lmadi: ${String(message).slice(0, 120)}`,
        null,
      );
    }
  }

  /** Telegram fayli (foydalanuvchi yuborgan rasm): `getFile` + yuklab olish; hajm `maxBytes` dan oshmasligi kerak. */
  async downloadFile(fileId: string, maxBytes: number): Promise<Buffer> {
    const info = await this.call<{ file_path?: string; file_size?: number }>(
      'getFile',
      { file_id: fileId },
    );
    if (!info.file_path) throw new TelegramError('Fayl topilmadi', null);
    if ((info.file_size ?? 0) > maxBytes)
      throw new TelegramError('Fayl juda katta', null);
    const { token, apiBase } = telegramConfig();
    try {
      const response = await axios.get<ArrayBuffer>(
        `${apiBase}/file/bot${token}/${info.file_path}`,
        {
          responseType: 'arraybuffer',
          timeout: 20_000,
          maxContentLength: maxBytes,
          httpsAgent,
          httpAgent,
        },
      );
      return Buffer.from(response.data);
    } catch (error) {
      throw new TelegramError(
        `Faylni yuklab bo‘lmadi: ${isAxiosError(error) ? (error.code ?? error.message) : String(error)}`.slice(
          0,
          160,
        ),
        null,
      );
    }
  }

  sendMessage(
    chatId: number | string,
    text: string,
    extra: Record<string, unknown> = {},
  ) {
    return this.call('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra,
    });
  }

  /**
   * Rasm / video / hujjat. `source` — Buffer (yuklanadi) yoki Telegram file_id (qayta yuklanmaydi).
   * Telegram qaytargan file_id ni qaytaradi: keyingi ota-onalarga shu id bilan yuboriladi.
   */
  async sendMedia(
    chatId: number | string,
    kind: 'photo' | 'video' | 'document',
    source: Buffer | string,
    options: {
      caption?: string;
      filename: string;
      mime: string;
      replyMarkup?: Record<string, unknown>;
      protectContent?: boolean;
    },
  ): Promise<string | null> {
    const method =
      kind === 'photo'
        ? 'sendPhoto'
        : kind === 'video'
          ? 'sendVideo'
          : 'sendDocument';
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (options.caption) {
      form.append('caption', options.caption);
      form.append('parse_mode', 'HTML');
    }
    if (options.replyMarkup)
      form.append('reply_markup', JSON.stringify(options.replyMarkup));
    if (options.protectContent) form.append('protect_content', 'true');
    if (kind === 'video') form.append('supports_streaming', 'true');
    if (typeof source === 'string') form.append(kind, source);
    else
      form.append(
        kind,
        new Blob([new Uint8Array(source)], { type: options.mime }),
        options.filename,
      );
    const result = await this.call<{
      photo?: { file_id: string }[];
      video?: { file_id: string };
      document?: { file_id: string };
    }>(method, form, typeof source === 'string' ? 20_000 : 180_000);
    return (
      (kind === 'photo'
        ? result.photo?.at(-1)?.file_id
        : kind === 'video'
          ? result.video?.file_id
          : result.document?.file_id) ?? null
    );
  }

  /** Rasm + izoh (JPEG baytlari to‘g‘ridan-to‘g‘ri yuklanadi). */
  sendPhoto(
    chatId: number | string,
    photo: Buffer,
    caption: string,
    extra: Record<string, unknown> = {},
    mime: 'image/jpeg' | 'image/png' = 'image/jpeg',
  ) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    for (const [key, value] of Object.entries(extra)) {
      form.append(
        key,
        typeof value === 'string' ? value : JSON.stringify(value),
      );
    }
    form.append(
      'photo',
      new Blob([new Uint8Array(photo)], { type: mime }),
      mime === 'image/png' ? 'card.png' : 'photo.jpg',
    );
    return this.call('sendPhoto', form);
  }
}
