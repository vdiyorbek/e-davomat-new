import {
  Body,
  Controller,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  Equals,
  IsBoolean,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import {
  FACEAI_BACKFILL_CONFIRM,
  FaceAiBackfillService,
} from './faceai-backfill.service';
import {
  MAX_UTC_OFFSET_MINUTES,
  MIN_UTC_OFFSET_MINUTES,
} from './faceai-backfill.rules';

export class FaceAiBackfillDto {
  /** Toshkent sanasi. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Sana YYYY-MM-DD formatida bo‘lsin',
  })
  from!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Sana YYYY-MM-DD formatida bo‘lsin',
  })
  to!: string;

  /** Kamera mahalliy vaqtining UTC dan farqi, daqiqada (15 ga karrali). Standart: 300. */
  @IsOptional()
  @IsInt()
  @Min(MIN_UTC_OFFSET_MINUTES)
  @Max(MAX_UTC_OFFSET_MINUTES)
  utcOffsetMinutes?: number;
}

export class FaceAiBackfillApplyDto extends FaceAiBackfillDto {
  @Equals(FACEAI_BACKFILL_CONFIRM, { message: 'Qo‘shish tasdiqlanmagan' })
  confirm!: string;

  /** Vaqt zonasi bazadagi voqealar bilan tekshirilmagan bo‘lsa ham yozishga rozilik. */
  @IsOptional()
  @IsBoolean()
  acceptUnverified?: boolean;
}

/** FaceAI kamerasi xotirasidagi yozuvlardan tizimga tushmagan voqealarni tiklash. Faqat bosh administrator. */
@Controller('terminals')
@Roles(UserRole.SUPER_ADMIN)
export class FaceAiBackfillController {
  constructor(private readonly backfill: FaceAiBackfillService) {}

  /** Faqat o‘qiydi (≈45 s gacha): kamerada nechta yozuv bor, nechtasi bazada yo‘q, vaqt zonasi to‘g‘rimi. */
  @Post(':id/faceai/backfill/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  preview(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FaceAiBackfillDto,
  ) {
    return this.backfill.preview(id, {
      from: dto.from,
      to: dto.to,
      utcOffsetMinutes: dto.utcOffsetMinutes,
    });
  }

  @Audit('terminal.faceai_backfill', 'terminal')
  @Post(':id/faceai/backfill/apply')
  @HttpCode(200)
  apply(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FaceAiBackfillApplyDto,
  ) {
    return this.backfill.apply(id, {
      from: dto.from,
      to: dto.to,
      utcOffsetMinutes: dto.utcOffsetMinutes,
      acceptUnverified: dto.acceptUnverified,
    });
  }
}
