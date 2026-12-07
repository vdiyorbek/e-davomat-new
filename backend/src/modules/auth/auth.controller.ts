import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { AuthService } from './auth.service';
import { TelegramLinkService } from './telegram-link.service';
import { Public } from './decorators/public.decorator';
import { LoginDto } from './dto/login.dto';
import { AuthOriginGuard } from './guards/auth-origin.guard';
import { Audit } from '../audit/audit.decorator';

const REFRESH_COOKIE = 'davomat_refresh';

/** Kirish qurilmasi: User-Agent va IP (faol qurilmalar ro‘yxati uchun). */
function deviceOf(request: Request) {
  const agent = request.headers['user-agent'];
  return {
    userAgent: typeof agent === 'string' ? agent.slice(0, 255) : null,
    ip: (request.ip ?? '').slice(0, 64) || null,
  };
}

@Controller('auth')
@UseGuards(AuthOriginGuard, ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly telegramLink: TelegramLinkService,
    private readonly config: ConfigService,
  ) {}

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'strict',
      path: '/api/auth',
    };
  }

  private readRefreshCookie(request: Request): string | undefined {
    const cookies = request.cookies as Record<string, unknown> | undefined;

    const value = cookies?.[REFRESH_COOKIE];

    return typeof value === 'string' ? value : undefined;
  }

  private writeRefreshCookie(
    response: Response,
    token: string,
    expiresAt: Date,
  ): void {
    response.cookie(REFRESH_COOKIE, token, {
      ...this.cookieOptions(),
      expires: expiresAt,
    });
  }

  @Audit('auth.login', 'user')
  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(dto, deviceOf(request));

    this.writeRefreshCookie(response, result.refreshToken, result.expiresAt);

    return result.body;
  }

  /** Telegram mini app: `initData` imzosi bilan kirish (parolsiz, qisqa sessiya). */
  @Audit('auth.telegram', 'user')
  @Public()
  @Post('telegram')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async telegram(
    @Body() body: { initData?: unknown },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const initData = typeof body?.initData === 'string' ? body.initData : '';
    const result = await this.telegramLink.loginWithInitData(
      initData,
      deviceOf(request),
    );

    this.writeRefreshCookie(response, result.refreshToken, result.expiresAt);

    return result.body;
  }

  /**
   * Telegram mini app: login va parol bilan BIR MARTA ulash (keyin parolsiz kiriladi).
   * Telegram imzosi (initData) majburiy; urinishlar cheklangan.
   */
  @Audit('auth.telegram_link', 'user')
  @Public()
  @Post('telegram/link')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async linkTelegram(
    @Body() body: { initData?: unknown; login?: unknown; password?: unknown },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const initData = typeof body?.initData === 'string' ? body.initData : '';
    const login = typeof body?.login === 'string' ? body.login : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!initData || !login || !password || password.length > 128)
      throw new BadRequestException('Login va parolni kiriting');
    const result = await this.telegramLink.linkWithCredentials(
      initData,
      login,
      password,
      deviceOf(request),
    );

    this.writeRefreshCookie(response, result.refreshToken, result.expiresAt);

    return result.body;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.refresh(
      this.readRefreshCookie(request),
      deviceOf(request),
    );

    this.writeRefreshCookie(response, result.refreshToken, result.expiresAt);

    return result.body;
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.logout(this.readRefreshCookie(request));

    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }
}
