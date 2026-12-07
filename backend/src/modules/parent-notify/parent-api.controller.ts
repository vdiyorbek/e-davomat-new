import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import { Public } from '../auth/decorators/public.decorator';
import { ParentApiService } from './parent-api.service';
import { TelegramInitDataGuard } from './telegram-init-data.guard';
import type { ParentLink, ParentRequest } from './telegram-init-data.guard';

function linkOf(request: ParentRequest): ParentLink {
  if (!request.parentLink) throw new Error('parentLink yo‘q');
  return request.parentLink;
}

/** Telegram Mini App uchun. Autentifikatsiya: `X-Telegram-Init-Data` imzosi. */
@Public()
@UseGuards(TelegramInitDataGuard)
@Controller('parent')
export class ParentApiController {
  constructor(private readonly service: ParentApiService) {}

  @Get('me')
  @Header('Cache-Control', 'private, no-store')
  me(@Req() request: ParentRequest) {
    return this.service.me(linkOf(request));
  }

  /** Farzandni o‘z ro‘yxatidan chiqarish (qaytarib bo‘lmaydi; qayta qo‘shish — administrator tasdig‘i bilan). */
  @Post('children/:personId/remove')
  @HttpCode(200)
  removeChild(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
  ) {
    return this.service.removeChild(linkOf(request), personId);
  }

  /** Farzandni rasm va tug‘ilgan sana orqali qidirish (1-qadam) va tasdiqlash (2-qadam). */
  @Post('children/face-search')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 4, parts: 5 },
    }),
  )
  faceSearch(
    @Req() request: ParentRequest,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.service.faceSearch(linkOf(request), body, file);
  }

  @Post('children/face-confirm')
  @HttpCode(200)
  faceConfirm(
    @Req() request: ParentRequest,
    @Body() body: { personId?: unknown; relation?: unknown },
  ) {
    return this.service.faceConfirm(linkOf(request), body);
  }

  @Get('feedback')
  @Header('Cache-Control', 'private, no-store')
  feedbackList(@Req() request: ParentRequest) {
    return this.service.feedbackList(linkOf(request));
  }

  @Post('feedback')
  @HttpCode(201)
  feedbackCreate(
    @Req() request: ParentRequest,
    @Body() body: { kind?: unknown; message?: unknown },
  ) {
    return this.service.feedbackCreate(linkOf(request), body);
  }

  @Get('billing/payments')
  @Header('Cache-Control', 'private, no-store')
  payments(@Req() request: ParentRequest) {
    return this.service.payments(linkOf(request));
  }

  @Post('billing/click')
  @HttpCode(200)
  clickLink(@Req() request: ParentRequest, @Body() body: { plan?: unknown }) {
    return this.service.clickLink(linkOf(request), body?.plan);
  }

  /** Bugungi holat: barcha farzandlar (bosh ekran). */
  @Get('today')
  @Header('Cache-Control', 'private, no-store')
  today(@Req() request: ParentRequest) {
    return this.service.today(linkOf(request));
  }

  @Patch('me')
  update(
    @Req() request: ParentRequest,
    @Body()
    body: {
      language?: unknown;
      arrival?: unknown;
      leave?: unknown;
      absent?: unknown;
      excuse?: unknown;
    },
  ) {
    return this.service.updateMe(linkOf(request), body ?? {});
  }

  @Get('children/:personId/attendance')
  @Header('Cache-Control', 'private, no-store')
  attendance(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
    @Query('month') month?: string,
  ) {
    return this.service.monthAttendance(linkOf(request), personId, month);
  }

  /** Farzand arizalari (holati bilan). */
  @Get('children/:personId/excuses')
  @Header('Cache-Control', 'private, no-store')
  excuses(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
  ) {
    return this.service.listExcuses(linkOf(request), personId);
  }

  /** «Darsga bormaslik» arizasini yuborish (rasm yoki PDF). Maktab administratori tasdiqlaydi. */
  @Post('children/:personId/excuses')
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 6, parts: 7 },
    }),
  )
  submitExcuse(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.service.submitExcuse(linkOf(request), personId, body, file);
  }

  @Get('children/:personId/photo')
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async photo(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
  ): Promise<StreamableFile> {
    const buffer = await this.service.photo(linkOf(request), personId);
    return new StreamableFile(buffer, {
      type: 'image/jpeg',
      disposition: 'inline',
      length: buffer.length,
    });
  }

  @Get('children/:personId/photos/:date/:direction')
  @Header('Cache-Control', 'private, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async eventPhoto(
    @Req() request: ParentRequest,
    @Param('personId', ParseIntPipe) personId: number,
    @Param('date') date: string,
    @Param('direction') direction: string,
  ): Promise<StreamableFile> {
    const buffer = await this.service.eventPhoto(
      linkOf(request),
      personId,
      date,
      direction,
    );
    return new StreamableFile(buffer, {
      type: 'image/jpeg',
      disposition: 'inline',
      length: buffer.length,
    });
  }
}
