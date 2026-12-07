import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  Equals,
  IsIn,
  IsInt,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import {
  FACEAI_DELETE_CONFIRM,
  FaceAiCleanupService,
  type FaceAiDeleteScope,
} from './faceai-cleanup.service';

export class FaceAiDeleteDto {
  @IsIn(['STALE', 'UNKNOWN', 'ALL', 'ONE'])
  scope!: FaceAiDeleteScope;

  /** `ONE`: o‘chiriladigan shaxsning PNFL'i. */
  @ValidateIf((dto: FaceAiDeleteDto) => dto.scope === 'ONE')
  @Matches(/^\d{14}$/, { message: 'PNFL 14 ta raqamdan iborat bo‘lishi kerak' })
  pnfl?: string;

  /** Boshqa rejimlar: foydalanuvchi ko‘rgan son. Kameradagi hozirgi son bilan aynan mos kelishi shart. */
  @ValidateIf((dto: FaceAiDeleteDto) => dto.scope !== 'ONE')
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  expectedCount?: number;

  @Equals(FACEAI_DELETE_CONFIRM, { message: 'O‘chirish tasdiqlanmagan' })
  confirm!: string;
}

/** FaceAI kamerasidagi shaxslarni ko‘rish (maktab ro‘yxati bilan solishtirish) va o‘chirish. Faqat bosh administrator. */
@Controller('terminals')
@Roles(UserRole.SUPER_ADMIN)
export class FaceAiCleanupController {
  constructor(private readonly cleanup: FaceAiCleanupService) {}

  /** Faqat o‘qiydi (≈45 s gacha): kamerada nechta shaxs, ulardan nechtasi maktab ro‘yxatida yo‘q. */
  @Post(':id/faceai/persons/scan')
  @HttpCode(200)
  scan(@Param('id', ParseIntPipe) id: number) {
    return this.cleanup.scan(id);
  }

  @Audit('terminal.faceai_delete_persons', 'terminal')
  @Post(':id/faceai/persons/delete')
  @HttpCode(200)
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FaceAiDeleteDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.cleanup.deletePersons(
      id,
      { scope: dto.scope, pnfl: dto.pnfl, expectedCount: dto.expectedCount },
      request.authUser?.id ?? null,
    );
  }
}
