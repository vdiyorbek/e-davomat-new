import { Type } from 'class-transformer';
import { IsEnum, ValidateNested } from 'class-validator';

import { GetDailyAttendanceQueryDto } from '../../daily-attendance/dto/get-daily-attendance-query.dto';

export enum ExportKind {
  /** Kunma-kun qatorlar. */
  ROWS = 'ROWS',
  /** Jamlama: sanalar ustunlarda. */
  SUMMARY = 'SUMMARY',
}

export enum ExportMembership {
  STUDENT = 'STUDENT',
  TEACHER = 'TEACHER',
}

export class CreateExportJobDto {
  @IsEnum(ExportKind)
  kind!: ExportKind;

  @IsEnum(ExportMembership)
  membershipType!: ExportMembership;

  /** Ro‘yxatdagi filtrlar (`date` — boshi, `dateTo` — oxiri). */
  @ValidateNested()
  @Type(() => GetDailyAttendanceQueryDto)
  query!: GetDailyAttendanceQueryDto;
}
