import { createHash, timingSafeEqual } from 'node:crypto';

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ParentBillingService, PLAN_MONTHS } from './parent-billing.service';
import type { BillingPlan } from './parent-billing.service';
import { str } from './str';
import { telegramConfig } from './telegram-api.service';

type Row = Record<string, unknown>;

/** Click SHOP API javob kodlari. */
const OK = 0;
const SIGN_FAILED = -1;
const BAD_AMOUNT = -2;
const ACTION_NOT_FOUND = -3;
const ALREADY_PAID = -4;
const ORDER_NOT_FOUND = -5;
const TRANSACTION_NOT_FOUND = -6;
const REQUEST_ERROR = -8;
const CANCELLED = -9;

export interface ClickReply {
  click_trans_id: string;
  merchant_trans_id: string;
  merchant_prepare_id?: string;
  merchant_confirm_id?: string;
  error: number;
  error_note: string;
}

const md5 = (value: string): string =>
  createHash('md5').update(value).digest('hex');

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a.toLowerCase());
  const right = Buffer.from(b.toLowerCase());
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Click SHOP API: to‘lov havolasi va Click so‘rovlari (Prepare / Complete).
 * Imzo: MD5(click_trans_id + service_id + SECRET + merchant_trans_id [+ merchant_prepare_id] + amount + action + sign_time).
 * Summa va buyurtma serverdan olinadi; ota-ona summani o‘zgartira olmaydi.
 */
@Injectable()
export class ParentClickService {
  private readonly logger = new Logger(ParentClickService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly billing: ParentBillingService,
  ) {}

  // ───────────────────────── to‘lov havolasi ─────────────────────────

  /** Ota-ona uchun to‘lov buyurtmasi yaratadi va Click to‘lov havolasini qaytaradi. */
  async createPayLink(linkId: number, plan: unknown) {
    const config = await this.billing.config();
    if (!config.enabled || !config.click)
      throw new BadRequestException('Click orqali to‘lov yoqilmagan');
    if (plan !== 'MONTH' && plan !== 'YEAR')
      throw new BadRequestException('Tarif noto‘g‘ri');
    const amount = plan === 'MONTH' ? config.monthPrice : config.yearPrice;
    const result = await this.dataSource.query<{ insertId: number }>(
      "INSERT INTO parent_payments (linkId, plan, amount, status, provider) VALUES (?, ?, ?, 'CREATED', 'CLICK')",
      [linkId, plan, amount],
    );
    const paymentId = Number(result.insertId);
    const { publicUrl } = telegramConfig();
    const params = new URLSearchParams({
      service_id: config.click.serviceId,
      merchant_id: config.click.merchantId,
      amount: String(amount),
      transaction_param: String(paymentId),
    });
    if (publicUrl.startsWith('https://'))
      params.set('return_url', `${publicUrl}/parent?tab=settings&page=billing`);
    return {
      paymentId,
      amount,
      url: `https://my.click.uz/services/pay?${params.toString()}`,
    };
  }

  // ───────────────────────── Click so‘rovlari ─────────────────────────

  private reply(
    body: Record<string, unknown>,
    error: number,
    note: string,
    extra: Partial<ClickReply> = {},
  ): ClickReply {
    // Click rad etgan so‘rovning sababi log’da ko‘rinsin (maxfiy kalit yozilmaydi).
    if (error !== OK)
      this.logger.warn(
        `Click rad etdi: action=${str(body.action ?? '')} error=${error} (${note}) merchant_trans_id=${str(body.merchant_trans_id ?? '')} amount=${str(body.amount ?? '')} service_id=${str(body.service_id ?? '')}`,
      );
    return {
      click_trans_id: str(body.click_trans_id ?? ''),
      merchant_trans_id: str(body.merchant_trans_id ?? ''),
      ...extra,
      error,
      error_note: note,
    };
  }

  private verify(
    body: Record<string, unknown>,
    secret: string,
    complete: boolean,
  ): boolean {
    const text = (key: string) => str(body[key] ?? '');
    const raw = [
      text('click_trans_id'),
      text('service_id'),
      secret,
      text('merchant_trans_id'),
      ...(complete ? [text('merchant_prepare_id')] : []),
      text('amount'),
      text('action'),
      text('sign_time'),
    ].join('');
    return sameHex(md5(raw), text('sign_string'));
  }

  private async load(body: Record<string, unknown>): Promise<{
    row: Row | null;
    config: Awaited<ReturnType<ParentBillingService['config']>>;
  }> {
    const config = await this.billing.config();
    const id = str(body.merchant_trans_id ?? '');
    if (!/^\d{1,18}$/.test(id)) return { row: null, config };
    const [row]: Row[] = await this.dataSource.query(
      `SELECT id, linkId, plan, amount, status, provider, clickTransId
         FROM parent_payments WHERE id = ?`,
      [id],
    );
    return { row: row ?? null, config };
  }

  /** Click Prepare (action=0): buyurtma va summani tekshiradi, tranzaksiyani biriktiradi. */
  async prepare(body: Record<string, unknown>): Promise<ClickReply> {
    try {
      const { row, config } = await this.load(body);
      if (!config.click || !config.enabled)
        return this.reply(body, REQUEST_ERROR, 'Click yoqilmagan');
      if (str(body.service_id ?? '') !== config.click.serviceId)
        return this.reply(body, REQUEST_ERROR, 'service_id mos emas');
      if (!this.verify(body, config.click.secret, false))
        return this.reply(body, SIGN_FAILED, 'SIGN CHECK FAILED!');
      if (str(body.action ?? '') !== '0')
        return this.reply(body, ACTION_NOT_FOUND, 'Action not found');
      if (!row || str(row.provider) !== 'CLICK')
        return this.reply(body, ORDER_NOT_FOUND, 'Order not found');
      if (Number(str(body.amount ?? '')) !== Number(row.amount))
        return this.reply(body, BAD_AMOUNT, 'Incorrect parameter amount');
      const status = str(row.status);
      if (status === 'PAID')
        return this.reply(body, ALREADY_PAID, 'Already paid');
      if (status === 'FAILED')
        return this.reply(body, CANCELLED, 'Transaction cancelled');
      const transId = str(body.click_trans_id ?? '');
      if (!/^\d{1,30}$/.test(transId))
        return this.reply(body, REQUEST_ERROR, 'click_trans_id noto‘g‘ri');
      // Bir buyurtma uchun faqat bitta Click tranzaksiya.
      if (row.clickTransId && str(row.clickTransId) !== transId)
        return this.reply(body, REQUEST_ERROR, 'Transaction mismatch');
      await this.dataSource.query(
        "UPDATE parent_payments SET status = 'PREPARED', clickTransId = ? WHERE id = ? AND status IN ('CREATED', 'PREPARED')",
        [transId, Number(row.id)],
      );
      return this.reply(body, OK, 'Success', {
        merchant_prepare_id: str(row.id),
      });
    } catch (error) {
      this.logger.error(`Click prepare: ${(error as Error).message}`);
      return this.reply(body, REQUEST_ERROR, 'Internal error');
    }
  }

  /** Click Complete (action=1): to‘lov o‘tdi — obuna davri qo‘shiladi (takror so‘rovda ham bir marta). */
  async complete(body: Record<string, unknown>): Promise<ClickReply> {
    let activated: { linkId: number; until: Date } | null = null;
    let result: ClickReply;
    try {
      const { config } = await this.load(body);
      if (!config.click || !config.enabled)
        return this.reply(body, REQUEST_ERROR, 'Click yoqilmagan');
      if (str(body.service_id ?? '') !== config.click.serviceId)
        return this.reply(body, REQUEST_ERROR, 'service_id mos emas');
      if (!this.verify(body, config.click.secret, true))
        return this.reply(body, SIGN_FAILED, 'SIGN CHECK FAILED!');
      if (str(body.action ?? '') !== '1')
        return this.reply(body, ACTION_NOT_FOUND, 'Action not found');

      const clickError = Number(str(body.error ?? '0'));
      result = await this.dataSource.transaction(async (manager) => {
        const [row]: Row[] = await manager.query(
          `SELECT id, linkId, plan, amount, status, provider, clickTransId
             FROM parent_payments WHERE id = ? FOR UPDATE`,
          [str(body.merchant_trans_id ?? '').replace(/\D/g, '') || '0'],
        );
        if (!row || str(row.provider) !== 'CLICK')
          return this.reply(body, ORDER_NOT_FOUND, 'Order not found');
        if (str(body.merchant_prepare_id ?? '') !== str(row.id))
          return this.reply(
            body,
            TRANSACTION_NOT_FOUND,
            'Transaction not found',
          );
        if (
          !row.clickTransId ||
          str(row.clickTransId) !== str(body.click_trans_id ?? '')
        )
          return this.reply(
            body,
            TRANSACTION_NOT_FOUND,
            'Transaction not found',
          );
        if (Number(str(body.amount ?? '')) !== Number(row.amount))
          return this.reply(body, BAD_AMOUNT, 'Incorrect parameter amount');
        const status = str(row.status);
        if (status === 'PAID')
          return this.reply(body, ALREADY_PAID, 'Already paid', {
            merchant_confirm_id: str(row.id),
          });
        if (status === 'FAILED')
          return this.reply(body, CANCELLED, 'Transaction cancelled');
        if (clickError < 0) {
          // Click to‘lovni bekor qildi (karta xatosi va h.k.).
          await manager.query(
            "UPDATE parent_payments SET status = 'FAILED' WHERE id = ? AND status IN ('CREATED', 'PREPARED')",
            [Number(row.id)],
          );
          return this.reply(body, CANCELLED, 'Transaction cancelled');
        }
        const plan = str(row.plan) as BillingPlan;
        if (!(plan in PLAN_MONTHS))
          return this.reply(body, REQUEST_ERROR, 'Plan not found');
        const until = await this.billing.applyPaid(
          manager,
          { id: Number(row.id), linkId: Number(row.linkId), plan },
          {
            providerChargeId: str(body.click_paydoc_id ?? '') || null,
            clickTransId: str(body.click_trans_id ?? ''),
          },
        );
        if (until) activated = { linkId: Number(row.linkId), until };
        return this.reply(body, OK, 'Success', {
          merchant_confirm_id: str(row.id),
        });
      });
    } catch (error) {
      this.logger.error(`Click complete: ${(error as Error).message}`);
      return this.reply(body, REQUEST_ERROR, 'Internal error');
    }
    if (activated) {
      const done: { linkId: number; until: Date } = activated;
      await this.billing.notifyPaid(done.linkId, done.until);
    }
    return result;
  }
}
