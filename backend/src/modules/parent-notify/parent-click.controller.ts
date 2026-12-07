import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';

import { Public } from '../auth/decorators/public.decorator';
import { ParentClickService } from './parent-click.service';

/**
 * Click SHOP API chaqiruvlari (Click serveridan, JWT yo‘q). Himoya — har so‘rovdagi MD5 imzo.
 * Click kabinetida: Prepare — /api/billing/click/prepare, Complete — /api/billing/click/complete.
 */
@Public()
@Controller('billing/click')
export class ParentClickController {
  private readonly logger = new Logger('ParentClickController');

  constructor(private readonly click: ParentClickService) {}

  /** Click kelgan har bir so‘rovni yozadi (maxfiy maydonlarsiz) — so‘rov yetib kelyaptimi, shuni bilish uchun. */
  private trace(kind: string, body: Record<string, unknown> | undefined) {
    const b = body ?? {};
    this.logger.log(
      `Click ${kind} keldi: action=${String(b.action ?? '')} merchant_trans_id=${String(b.merchant_trans_id ?? '')} service_id=${String(b.service_id ?? '')} amount=${String(b.amount ?? '')} error=${String(b.error ?? '')}`,
    );
  }

  @Post('prepare')
  @HttpCode(200)
  prepare(@Body() body: Record<string, unknown>) {
    this.trace('prepare', body);
    return this.click.prepare(body ?? {});
  }

  @Post('complete')
  @HttpCode(200)
  complete(@Body() body: Record<string, unknown>) {
    this.trace('complete', body);
    return this.click.complete(body ?? {});
  }
}
