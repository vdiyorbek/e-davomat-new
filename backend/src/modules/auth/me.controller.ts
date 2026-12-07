import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import type { AuthenticatedRequest } from './interfaces/authenticated-request.interface';
import { Roles } from './decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';

@Controller('me')
@Roles(...Object.values(UserRole))
@UseGuards(ThrottlerGuard)
export class MeController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessions: SessionsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  getProfile(@Req() request: AuthenticatedRequest) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return {
      id: user.id,
      login: user.login,
      firstName: user.firstName,
      lastName: user.lastName,
      middleName: user.middleName,
      role: user.role,
      regionId: user.regionId,
      districtId: user.districtId,
      schoolId: user.schoolId,
      photoUrl: user.photoUrl,
      mustChangePassword: user.mustChangePassword === true,
    };
  }

  /** O‘zim kirgan qurilmalar (faol sessiyalar). */
  @Get('sessions')
  @Header('Cache-Control', 'no-store')
  listSessions(@Req() request: AuthenticatedRequest) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.sessions.list(user.id, user.sessionId);
  }

  /** Joriysidan boshqa barcha qurilmalardan chiqish. */
  @Audit('auth.sessions_revoke_others', 'user')
  @Delete('sessions')
  async revokeOtherSessions(@Req() request: AuthenticatedRequest) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return {
      revoked: await this.sessions.revokeAll(user.id, user.sessionId),
    };
  }

  @Audit('auth.session_revoke', 'user')
  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    await this.sessions.revoke(user.id, sessionId);
  }

  @Audit('auth.password_change', 'user')
  @Post('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    await this.authService.changePassword(user.id, user.sessionId, dto);
  }
}
