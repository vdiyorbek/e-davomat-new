import {
  Controller,
  Delete,
  Body,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { Audit } from '../audit/audit.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { Roles } from './decorators/roles.decorator';
import type { AuthenticatedRequest } from './interfaces/authenticated-request.interface';
import { TelegramLinkService } from './telegram-link.service';

/** Profil sahifasi uchun: Telegram hisobini ulash / uzish. */
@Controller('telegram-link')
@Roles(...Object.values(UserRole))
@UseGuards(ThrottlerGuard)
export class TelegramLinkController {
  constructor(private readonly service: TelegramLinkService) {}

  private userId(request: AuthenticatedRequest): number {
    if (!request.authUser) throw new UnauthorizedException();
    return request.authUser.id;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Req() request: AuthenticatedRequest) {
    return this.service.status(this.userId(request));
  }

  @Audit('telegram.link.code', 'user')
  @Post('code')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  code(@Req() request: AuthenticatedRequest) {
    return this.service.createCode(this.userId(request));
  }

  @Audit('telegram.notify', 'user')
  @Patch()
  @HttpCode(HttpStatus.NO_CONTENT)
  async setNotify(
    @Body() body: { notify?: unknown },
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.service.setNotify(this.userId(request), body?.notify === true);
  }

  @Audit('telegram.unlink', 'user')
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async unlink(@Req() request: AuthenticatedRequest): Promise<void> {
    await this.service.unlink(this.userId(request));
  }
}
