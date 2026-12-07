import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';

import { TerminalCryptoService } from '../terminals/terminal-crypto.service';
import { BILLING_TEXTS } from './parent-billing-texts';
import { tashkentParts } from './parent-notify.service';
import { tashkentMonthStart } from './tashkent-time';
import { fill, isParentLanguage, TEXTS } from './parent-texts';
import type { ParentLanguage } from './parent-texts';
import { str } from './str';
import { TelegramApiService, telegramConfig } from './telegram-api.service';

type Row = Record<string, unknown>;

export type BillingPlan = 'MONTH' | 'YEAR';

export interface ClickConfig {
  serviceId: string;
  merchantId: string;
  merchantUserId: string;
  secret: string;
}

/** Hisobga olinadigan (pullik) xabarlar: keldi, chiqdi, kelmadi. Ariza natijasi va e’lonlar — bepul. */
const BILLABLE = new Set(['ARRIVED', 'LEFT', 'ABSENT']);

export const PLAN_MONTHS: Record<BillingPlan, number> = { MONTH: 1, YEAR: 12 };

export interface Config {
  enabled: boolean;
  /** Click SHOP API (to‘g‘ridan-to‘g‘ri Click ilovasi/QR); null — sozlanmagan. */
  click: ClickConfig | null;
  monthPrice: number;
  yearPrice: number;
  freeLimit: number;
  supportContact: string;
}

/** «1 / 2 / 5 000» ko‘rinishidagi summa. */
export function formatMoney(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function formatDay(date: Date): string {
  const [y, m, d] = tashkentParts(date).date.split('-');
  return `${d}.${m}.${y}`;
}

/**
 * Ota-onalar uchun obuna: bepul oylik limit (keldi/chiqdi/kelmadi — jami), undan keyin pullik obuna.
 * To‘lov — faqat Click (SHOP API), Mini App orqali; maxfiy kalit serverda shifrlangan saqlanadi.
 * To‘lov tizimi yoqilmaguncha hamma xabar bepul.
 */
@Injectable()
export class ParentBillingService {
  private readonly logger = new Logger(ParentBillingService.name);
  private cache: { at: number; config: Config } | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly crypto: TerminalCryptoService,
    private readonly telegram: TelegramApiService,
  ) {}

  isBillable(kind: string): boolean {
    return BILLABLE.has(kind);
  }

  // ───────────────────────── sozlama ─────────────────────────

  async config(): Promise<Config> {
    if (this.cache && Date.now() - this.cache.at < 30_000)
      return this.cache.config;
    const [row]: Row[] = await this.dataSource.query(
      'SELECT enabled, monthPrice, yearPrice, freeLimit, supportContact, clickServiceId, clickMerchantId, clickMerchantUserId, clickSecretEnc FROM parent_billing_config WHERE id = 1',
    );
    let click: ClickConfig | null = null;
    try {
      const secret = row?.clickSecretEnc
        ? this.crypto.decrypt(str(row.clickSecretEnc))
        : '';
      if (
        secret &&
        row?.clickServiceId &&
        row?.clickMerchantId &&
        row?.clickMerchantUserId
      )
        click = {
          serviceId: str(row.clickServiceId),
          merchantId: str(row.clickMerchantId),
          merchantUserId: str(row.clickMerchantUserId),
          secret,
        };
    } catch {
      this.logger.warn('Click kalitini ochib bo‘lmadi (kalit o‘zgargan?)');
    }
    const config: Config = {
      enabled: Number(row?.enabled ?? 0) === 1 && click !== null,
      click,
      monthPrice: Number(row?.monthPrice ?? 5000),
      yearPrice: Number(row?.yearPrice ?? 45000),
      freeLimit: Number(row?.freeLimit ?? 20),
      supportContact: str(row?.supportContact ?? ''),
    };
    this.cache = { at: Date.now(), config };
    return config;
  }

  // ───────────────────────── limit va obuna ─────────────────────────

  private month(): string {
    return tashkentParts(new Date()).date.slice(0, 7);
  }

  async activeUntil(linkId: number): Promise<Date | null> {
    const [row]: Row[] = await this.dataSource.query(
      `SELECT MAX(periodEnd) AS until FROM parent_payments
        WHERE linkId = ? AND status = 'PAID' AND periodEnd > UTC_TIMESTAMP(3)`,
      [linkId],
    );
    return row?.until ? new Date(row.until as Date) : null;
  }

  private async used(linkId: number): Promise<number> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT used FROM parent_usage WHERE linkId = ? AND month = ?',
      [linkId, this.month()],
    );
    return Number(row?.used ?? 0);
  }

  async status(linkId: number) {
    const config = await this.config();
    const [until, used] = await Promise.all([
      this.activeUntil(linkId),
      this.used(linkId),
    ]);
    return {
      enabled: config.enabled,
      active: until !== null,
      until,
      used: Math.min(used, config.freeLimit),
      limit: config.freeLimit,
      monthPrice: config.monthPrice,
      yearPrice: config.yearPrice,
      click: config.enabled && config.click !== null,
    };
  }

  /** Pullik xabarni yuborish mumkinmi: to‘lov o‘chiq, obuna faol yoki bepul limit tugamagan. */
  async allow(linkId: number): Promise<boolean> {
    const config = await this.config();
    if (!config.enabled) return true;
    if (await this.activeUntil(linkId)) return true;
    return (await this.used(linkId)) < config.freeLimit;
  }

  /** Xabar yuborilgandan keyin: bepul limit hisobi; limit tugasa — ota-onaga bir marta tushuntirish. */
  async recordUse(
    linkId: number,
    chatId: number | string,
    language: ParentLanguage,
  ): Promise<void> {
    const config = await this.config();
    if (!config.enabled || (await this.activeUntil(linkId))) return;
    const month = this.month();
    await this.dataSource.query(
      `INSERT INTO parent_usage (linkId, month, used) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE used = used + 1`,
      [linkId, month],
    );
    const used = await this.used(linkId);
    // Limitning 75 foiziga yetganda bir marta ogohlantiramiz (20 tadan 15-xabarda).
    const warnAt =
      config.freeLimit >= 4 ? Math.floor(config.freeLimit * 0.75) : 0;
    if (warnAt > 0 && used === warnAt && used < config.freeLimit) {
      if (await this.claim(linkId, 'LIMIT_WARN', month)) {
        await this.telegram
          .sendMessage(
            chatId,
            fill(BILLING_TEXTS[language].limitWarn, {
              used,
              limit: config.freeLimit,
            }),
            { reply_markup: this.openAppKeyboard(language) },
          )
          .catch(() => undefined);
      }
    }
    if (used < config.freeLimit) return;
    const result = await this.dataSource.query<{ affectedRows: number }>(
      'UPDATE parent_usage SET noticeAt = UTC_TIMESTAMP(3) WHERE linkId = ? AND month = ? AND noticeAt IS NULL',
      [linkId, month],
    );
    if (Number(result.affectedRows ?? 0) !== 1) return;
    const t = BILLING_TEXTS[language];
    await this.telegram
      .sendMessage(chatId, fill(t.limitReached, { limit: config.freeLimit }), {
        reply_markup: this.openAppKeyboard(language),
      })
      .catch(() => undefined);
  }

  /** Eslatma yuborilganini belgilaydi. `true` — birinchi marta (yuborish kerak); takror ishga tushirishda `false`. */
  private async claim(
    linkId: number,
    kind: string,
    ref: string,
  ): Promise<boolean> {
    const result = await this.dataSource.query<{ affectedRows: number }>(
      'INSERT IGNORE INTO parent_reminders (linkId, kind, ref) VALUES (?, ?, ?)',
      [linkId, kind, ref],
    );
    return Number(result.affectedRows ?? 0) === 1;
  }

  /**
   * Obuna tugashiga 3 kundan kam qolgan pullik obunachilarga eslatma (har obuna muddati uchun bir marta).
   * Obuna allaqachon uzaytirilgan bo‘lsa (oxirgi sana uzoqda) yuborilmaydi; qo‘lda berilgan obunaga ham.
   */
  async sendExpiryReminders(): Promise<number> {
    const config = await this.config();
    if (!config.enabled) return 0;
    const rows: Row[] = await this.dataSource.query(
      `SELECT l.id AS linkId, l.chatId, l.language, p.periodEnd
         FROM parent_payments p
         JOIN (SELECT linkId, MAX(periodEnd) AS endAt FROM parent_payments WHERE status = 'PAID'
                GROUP BY linkId
               HAVING endAt > UTC_TIMESTAMP(3) AND endAt <= DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 3 DAY)) m
              ON m.linkId = p.linkId AND p.periodEnd = m.endAt AND p.status = 'PAID' AND p.plan IN ('MONTH', 'YEAR')
         JOIN parent_telegram_links l ON l.id = p.linkId AND l.blockedAt IS NULL
        LIMIT 5000`,
    );
    let sent = 0;
    for (const row of rows) {
      const until = new Date(row.periodEnd as Date);
      if (!(await this.claim(Number(row.linkId), 'EXPIRY', formatDay(until))))
        continue;
      const language: ParentLanguage = isParentLanguage(row.language)
        ? row.language
        : 'uz';
      try {
        await this.telegram.sendMessage(
          str(row.chatId),
          fill(BILLING_TEXTS[language].expiring, { until: formatDay(until) }),
          {
            reply_markup: this.openAppKeyboard(language),
          },
        );
        sent++;
      } catch (error) {
        this.logger.warn(`Eslatma yuborilmadi: ${(error as Error).message}`);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    }
    return sent;
  }

  /** Har kuni 10:00 da (Toshkent): obunasi tugayotganlarga eslatma. */
  @Cron('0 0 10 * * *', { timeZone: 'Asia/Tashkent' })
  async remindExpiring(): Promise<void> {
    try {
      const sent = await this.sendExpiryReminders();
      if (sent > 0) this.logger.log(`Obuna eslatmasi yuborildi: ${sent} ta`);
    } catch (error) {
      this.logger.error(`Obuna eslatmalari: ${(error as Error).message}`);
    }
  }

  // ───────────────────────── bot matnlari va tugmalar ─────────────────────────

  /** To‘lov faqat Mini App orqali: xabarlardagi tugma Mini App'ning «Sozlamalar» (obuna) sahifasini ochadi. */
  openAppKeyboard(language: ParentLanguage) {
    const { publicUrl } = telegramConfig();
    if (!publicUrl.startsWith('https://')) return undefined;
    return {
      inline_keyboard: [
        [
          {
            text: TEXTS[language].openApp,
            web_app: { url: `${publicUrl}/parent?tab=settings&page=billing` },
          },
        ],
      ],
    };
  }

  /**
   * To‘lov o‘tdi (Click yoki boshqa yo‘l): obuna davrini qo‘shadi — faol obuna bo‘lsa, uning oxiridan.
   * Tranzaksiya ichida chaqiriladi; to‘lov qatori allaqachon qulflangan bo‘lishi kerak.
   * Faqat «CREATED» yoki «PREPARED» holatdagi to‘lov yangilanadi (takror chaqiruv xavfsiz).
   */
  async applyPaid(
    manager: EntityManager,
    payment: { id: number; linkId: number; plan: BillingPlan },
    extra: { providerChargeId?: string | null; clickTransId?: string | null },
  ): Promise<Date | null> {
    await manager.query(
      'SELECT id FROM parent_telegram_links WHERE id = ? FOR UPDATE',
      [payment.linkId],
    );
    const [current]: Row[] = await manager.query(
      `SELECT MAX(periodEnd) AS until FROM parent_payments
        WHERE linkId = ? AND status = 'PAID' AND periodEnd > UTC_TIMESTAMP(3)`,
      [payment.linkId],
    );
    const start = current?.until ? new Date(current.until as Date) : new Date();
    await manager.query(
      `UPDATE parent_payments
          SET status = 'PAID', providerChargeId = ?, clickTransId = COALESCE(?, clickTransId),
              periodStart = ?, periodEnd = DATE_ADD(?, INTERVAL ? MONTH), paidAt = UTC_TIMESTAMP(3)
        WHERE id = ? AND status IN ('CREATED', 'PREPARED')`,
      [
        extra.providerChargeId ?? null,
        extra.clickTransId ?? null,
        start,
        start,
        PLAN_MONTHS[payment.plan],
        payment.id,
      ],
    );
    const [fresh]: Row[] = await manager.query(
      'SELECT periodEnd FROM parent_payments WHERE id = ?',
      [payment.id],
    );
    return fresh?.periodEnd ? new Date(fresh.periodEnd as Date) : null;
  }

  /** Obuna faollashgani haqida ota-onaga Telegram xabari. */
  async notifyPaid(linkId: number, until: Date): Promise<void> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT chatId, language FROM parent_telegram_links WHERE id = ?',
      [linkId],
    );
    if (!row) return;
    const language: ParentLanguage = isParentLanguage(row.language)
      ? row.language
      : 'uz';
    await this.telegram
      .sendMessage(
        str(row.chatId),
        fill(BILLING_TEXTS[language].paid, { until: formatDay(until) }),
      )
      .catch(() => undefined);
  }

  async terms(language: ParentLanguage): Promise<string> {
    const config = await this.config();
    return fill(BILLING_TEXTS[language].terms, {
      limit: config.freeLimit,
      monthPrice: formatMoney(config.monthPrice),
      yearPrice: formatMoney(config.yearPrice),
    });
  }

  async supportText(language: ParentLanguage): Promise<string> {
    const config = await this.config();
    return fill(BILLING_TEXTS[language].support, {
      contact: config.supportContact || '—',
    });
  }

  // ───────────────────────── «Dastur haqida» va ota-ona to‘lovlari ─────────────────────────

  /** Tashkilot ma’lumotlari (bo‘sh maydonlar — bo‘sh satr). */
  async about() {
    const [row]: Row[] = await this.dataSource.query(
      `SELECT aboutCompany, aboutInn, aboutAddress, aboutPhone, aboutEmail, aboutSite, aboutText, supportContact
         FROM parent_billing_config WHERE id = 1`,
    );
    return {
      company: str(row?.aboutCompany ?? ''),
      inn: str(row?.aboutInn ?? ''),
      address: str(row?.aboutAddress ?? ''),
      phone: str(row?.aboutPhone ?? ''),
      email: str(row?.aboutEmail ?? ''),
      site: str(row?.aboutSite ?? ''),
      text: str(row?.aboutText ?? ''),
      support: str(row?.supportContact ?? ''),
    };
  }

  /** Ota-onaning o‘z to‘lovlari (so‘nggi 30 ta; qo‘lda berilgan obuna ham ko‘rinadi). */
  async ownPayments(linkId: number) {
    const rows: Row[] = await this.dataSource.query(
      `SELECT id, plan, amount, status, createdAt, paidAt, periodStart, periodEnd
         FROM parent_payments WHERE linkId = ? ORDER BY id DESC LIMIT 30`,
      [linkId],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      plan: str(row.plan),
      amount: Number(row.amount),
      status: ['CREATED', 'PREPARED'].includes(str(row.status))
        ? 'PENDING'
        : str(row.status),
      createdAt: row.createdAt,
      paidAt: row.paidAt ?? null,
      periodStart: row.periodStart ?? null,
      periodEnd: row.periodEnd ?? null,
    }));
  }

  // ───────────────────────── Bosh administrator ─────────────────────────

  async adminView() {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT enabled, monthPrice, yearPrice, freeLimit, supportContact, clickServiceId, clickMerchantId, clickMerchantUserId, clickSecretEnc FROM parent_billing_config WHERE id = 1',
    );
    const config = await this.config();
    const monthStart = tashkentMonthStart(this.month());
    const [stats]: Row[] = await this.dataSource.query(
      `SELECT
         (SELECT COUNT(DISTINCT linkId) FROM parent_payments WHERE status = 'PAID' AND periodEnd > UTC_TIMESTAMP(3)) AS subscribers,
         (SELECT COUNT(*) FROM parent_payments WHERE status = 'PAID' AND paidAt >= ?) AS paymentsMonth,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID' AND paidAt >= ?) AS revenueMonth,
         (SELECT COALESCE(SUM(amount), 0) FROM parent_payments WHERE status = 'PAID') AS revenueTotal,
         (SELECT COUNT(*) FROM parent_telegram_links WHERE blockedAt IS NULL AND phoneKey IS NOT NULL) AS parents`,
      [monthStart, monthStart],
    );
    const recent: Row[] = await this.dataSource.query(
      `SELECT id, plan, amount, status, createdAt, paidAt, periodEnd
         FROM parent_payments WHERE status IN ('PAID', 'FAILED') ORDER BY id DESC LIMIT 30`,
    );
    return {
      enabled: Number(row?.enabled ?? 0) === 1,
      effective: config.enabled,
      about: await this.about(),
      click: {
        set: config.click !== null,
        serviceId: str(row?.clickServiceId ?? ''),
        merchantId: str(row?.clickMerchantId ?? ''),
        merchantUserId: str(row?.clickMerchantUserId ?? ''),
        // faqat oxirgi 4 belgi
        hint: config.click ? `…${config.click.secret.slice(-4)}` : null,
      },
      monthPrice: Number(row?.monthPrice ?? 5000),
      yearPrice: Number(row?.yearPrice ?? 45000),
      freeLimit: Number(row?.freeLimit ?? 20),
      supportContact: str(row?.supportContact ?? ''),
      stats: {
        subscribers: Number(stats?.subscribers ?? 0),
        parents: Number(stats?.parents ?? 0),
        paymentsMonth: Number(stats?.paymentsMonth ?? 0),
        revenueMonth: Number(stats?.revenueMonth ?? 0),
        revenueTotal: Number(stats?.revenueTotal ?? 0),
      },
      recent: recent.map((item) => ({
        id: Number(item.id),
        plan: str(item.plan),
        amount: Number(item.amount),
        status: str(item.status),
        createdAt: item.createdAt,
        paidAt: item.paidAt,
        periodEnd: item.periodEnd,
      })),
    };
  }

  async saveConfig(
    body: {
      enabled?: unknown;
      about?: Record<string, unknown>;
      click?: {
        serviceId?: unknown;
        merchantId?: unknown;
        merchantUserId?: unknown;
        secretKey?: unknown;
        clear?: unknown;
      };
      monthPrice?: unknown;
      yearPrice?: unknown;
      freeLimit?: unknown;
      supportContact?: unknown;
    },
    userId: number,
  ) {
    const [current]: Row[] = await this.dataSource.query(
      'SELECT enabled, monthPrice, yearPrice, freeLimit, supportContact, clickServiceId, clickMerchantId, clickMerchantUserId, clickSecretEnc FROM parent_billing_config WHERE id = 1',
    );
    const int = (value: unknown, name: string, min: number, max: number) => {
      const n = typeof value === 'string' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max)
        throw new BadRequestException(
          `${name}: ${min}–${max} oralig‘ida bo‘lishi kerak`,
        );
      return n;
    };
    const monthPrice =
      body.monthPrice === undefined
        ? Number(current?.monthPrice ?? 5000)
        : int(body.monthPrice, '1 oylik narx', 1000, 10_000_000);
    const yearPrice =
      body.yearPrice === undefined
        ? Number(current?.yearPrice ?? 45000)
        : int(body.yearPrice, '1 yillik narx', 1000, 100_000_000);
    const freeLimit =
      body.freeLimit === undefined
        ? Number(current?.freeLimit ?? 20)
        : int(body.freeLimit, 'Bepul limit', 0, 1000);
    const supportContact =
      body.supportContact === undefined
        ? str(current?.supportContact ?? '')
        : str(body.supportContact).trim().slice(0, 200);

    // Click SHOP API: bo‘sh qoldirilgan maydon o‘zgarmaydi; «clear» hammasini o‘chiradi.
    const clickIn = body.click ?? {};
    let clickServiceId = current?.clickServiceId
      ? str(current.clickServiceId)
      : null;
    let clickMerchantId = current?.clickMerchantId
      ? str(current.clickMerchantId)
      : null;
    let clickMerchantUserId = current?.clickMerchantUserId
      ? str(current.clickMerchantUserId)
      : null;
    let clickSecretEnc = current?.clickSecretEnc
      ? str(current.clickSecretEnc)
      : null;
    if (clickIn.clear === true) {
      clickServiceId = clickMerchantId = clickMerchantUserId = null;
      clickSecretEnc = null;
    } else {
      const idField = (value: unknown, name: string): string | undefined => {
        if (value === undefined || value === null || value === '')
          return undefined;
        const text = str(value).trim();
        if (!/^\d{1,16}$/.test(text))
          throw new BadRequestException(
            `${name}: faqat raqamlar bo‘lishi kerak`,
          );
        return text;
      };
      clickServiceId =
        idField(clickIn.serviceId, 'Click service_id') ?? clickServiceId;
      clickMerchantId =
        idField(clickIn.merchantId, 'Click merchant_id') ?? clickMerchantId;
      clickMerchantUserId =
        idField(clickIn.merchantUserId, 'Click merchant_user_id') ??
        clickMerchantUserId;
      const secretInput =
        typeof clickIn.secretKey === 'string' ? clickIn.secretKey.trim() : '';
      if (secretInput) {
        if (!/^[A-Za-z0-9]{8,64}$/.test(secretInput))
          throw new BadRequestException(
            'Click secret_key formati noto‘g‘ri (harf va raqamlar, 8–64 belgi)',
          );
        clickSecretEnc = this.crypto.encrypt(secretInput);
      }
    }
    const clickReady = Boolean(
      clickServiceId &&
      clickMerchantId &&
      clickMerchantUserId &&
      clickSecretEnc,
    );
    const enabled =
      body.enabled === undefined
        ? Number(current?.enabled ?? 0) === 1
        : body.enabled === true;
    if (enabled && !clickReady)
      throw new BadRequestException(
        'To‘lovni yoqish uchun avval Click kalitlarini kiriting',
      );
    if (enabled && !supportContact)
      throw new BadRequestException(
        'To‘lovni yoqish uchun yordam kontaktini kiriting (/support javobi uchun Click talab qiladi)',
      );
    if (yearPrice < monthPrice)
      throw new BadRequestException(
        '1 yillik narx 1 oylikdan kam bo‘lmasligi kerak',
      );

    await this.dataSource.query(
      `UPDATE parent_billing_config
          SET enabled = ?, clickServiceId = ?, clickMerchantId = ?,
              clickMerchantUserId = ?, clickSecretEnc = ?, monthPrice = ?, yearPrice = ?,
              freeLimit = ?, supportContact = ?, updatedByUserId = ?
        WHERE id = 1`,
      [
        enabled ? 1 : 0,
        clickServiceId,
        clickMerchantId,
        clickMerchantUserId,
        clickSecretEnc,
        monthPrice,
        yearPrice,
        freeLimit,
        supportContact || null,
        userId,
      ],
    );
    if (body.about && typeof body.about === 'object') {
      const text = (key: string, max: number): string | null => {
        const value = body.about?.[key];
        return typeof value === 'string' && value.trim()
          ? value.trim().slice(0, max)
          : null;
      };
      await this.dataSource.query(
        `UPDATE parent_billing_config
            SET aboutCompany = ?, aboutInn = ?, aboutAddress = ?, aboutPhone = ?,
                aboutEmail = ?, aboutSite = ?, aboutText = ?
          WHERE id = 1`,
        [
          text('company', 200),
          text('inn', 20),
          text('address', 300),
          text('phone', 60),
          text('email', 120),
          text('site', 200),
          text('text', 600),
        ],
      );
    }
    this.cache = null;
    return this.adminView();
  }
}
