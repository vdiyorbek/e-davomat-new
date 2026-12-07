import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { AiConfigService } from './ai-config.service';

/** AI (Gemini) kaliti va modeli — faqat bosh admin. Kalit javobda qaytarilmaydi. */
@Controller('system/ai-config')
@Roles(UserRole.SUPER_ADMIN)
export class AiConfigController {
  constructor(private readonly config: AiConfigService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  view() {
    return this.config.view();
  }

  @Audit('ai.config', 'ai')
  @Put()
  save(
    @Body() body: { apiKey?: unknown; model?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.config.save(body ?? {}, user.id);
  }

  @Audit('ai.key_remove', 'ai')
  @Delete('key')
  clearKey(@Req() request: AuthenticatedRequest) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.config.clearKey(user.id);
  }
}
