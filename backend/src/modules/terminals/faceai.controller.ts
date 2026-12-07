import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { FaceAiClockService } from './faceai-clock.service';
import {
  FACEAI_PUSH_URL,
  FaceAiSettingsService,
} from './faceai-settings.service';
import { FaceAiSyncService } from './faceai-sync.service';

class FaceAiSyncDto {
  /** Berilmasa — maktabning hamma faol shaxslari (paketlab). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(300)
  @IsInt({ each: true })
  @Min(1, { each: true })
  personIds?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(300)
  limit?: number;
}

export class FaceAiClockSyncDto {
  /** Farq 10 daqiqadan katta bo‘lsa ham soatni o‘rnatishga rozilik. */
  @IsOptional()
  @IsBoolean()
  acceptLargeDrift?: boolean;
}

export class FaceAiSettingsDto {
  /** Push rasmi: 0 — kamera olgan yuz, 2 — bazadagi namuna rasm. */
  @IsOptional()
  @IsIn([0, 2])
  uploadType?: 0 | 2;

  /** Bir odamni qayta tanish oralig‘i, soniyada. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  recognitionIntervalSeconds?: number;

  /** Ovozli xabarlar (hamma rollar uchun). Rele (eshik) o‘zgartirilmaydi. */
  @IsOptional()
  @IsIn(['on', 'off'])
  voice?: 'on' | 'off';

  /**
   * Kalitli push manzili (kalit yaratilganda bir marta ko‘rsatiladi). Maydon nomida `token` bor:
   * audit jurnali uni yashiradi.
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Matches(FACEAI_PUSH_URL, {
    message: 'Push manzili .../api/faceai-push/<kalit> ko‘rinishida bo‘lsin',
  })
  pushTokenUrl?: string;

  /** Heartbeat oralig‘i (soniya); kalitli push manzili bilan birga beriladi. */
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(600)
  heartbeatSeconds?: number;
}

@Controller('terminals')
@Roles(UserRole.SUPER_ADMIN)
export class FaceAiController {
  constructor(
    private readonly sync: FaceAiSyncService,
    private readonly clock: FaceAiClockService,
    private readonly settings: FaceAiSettingsService,
  ) {}

  @Get(':id/faceai/status')
  status(@Param('id', ParseIntPipe) id: number) {
    return this.sync.status(id);
  }

  /** Faqat-o‘qish so‘rovlari: kamera qaysi port/so‘rov turiga javob berishini ko‘rsatadi (≈40 s gacha). */
  @Post(':id/faceai/diagnose')
  @HttpCode(200)
  diagnose(@Param('id', ParseIntPipe) id: number) {
    return this.sync.diagnose(id);
  }

  @Get(':id/faceai/overview')
  overview(@Param('id', ParseIntPipe) id: number) {
    return this.sync.overview(id);
  }

  @Get(':id/faceai/events')
  events(@Param('id', ParseIntPipe) id: number) {
    return this.sync.recentEvents(id, 20);
  }

  @Audit('terminal.faceai_sync', 'terminal')
  @Post(':id/faceai/sync')
  @HttpCode(200)
  run(@Param('id', ParseIntPipe) id: number, @Body() dto: FaceAiSyncDto) {
    return this.sync.sync(id, dto);
  }

  /** Faqat o‘qiydi: kamera soati va server soati farqi. */
  @Get(':id/faceai/time')
  time(@Param('id', ParseIntPipe) id: number) {
    return this.clock.read(id);
  }

  /** Soatni server bilan moslaydi (katta farqda `LARGE_DRIFT`, `acceptLargeDrift` bilan tasdiqlanadi). */
  @Audit('terminal.faceai_time_sync', 'terminal')
  @Post(':id/faceai/time/sync')
  @HttpCode(200)
  syncTime(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FaceAiClockSyncDto,
  ) {
    return this.clock.sync(id, {
      acceptLargeDrift: dto.acceptLargeDrift === true,
    });
  }

  /** Faqat o‘qiydi: kameraning tanish sozlamalari (ovoz, rele, chegara) va tavsiya etilgan qiymatlar. */
  @Get(':id/faceai/settings')
  readSettings(@Param('id', ParseIntPipe) id: number) {
    return this.settings.read(id);
  }

  /** Tanlangan sozlamalarni kameraga yozadi (push rasmi, qayta tanish oralig‘i, ovoz, push manzili, heartbeat). */
  @Audit('terminal.faceai_settings', 'terminal')
  @Post(':id/faceai/settings/apply')
  @HttpCode(200)
  applySettings(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FaceAiSettingsDto,
  ) {
    return this.settings.apply(id, dto);
  }
}
