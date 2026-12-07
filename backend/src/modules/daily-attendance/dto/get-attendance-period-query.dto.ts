import { IsDateString, Matches } from 'class-validator';

import { GetDailyAttendanceQueryDto } from './get-daily-attendance-query.dto';

/** Davr bo‘yicha jamlama: `date` — boshi, `dateTo` — oxiri (majburiy). */
export class GetAttendancePeriodQueryDto extends GetDailyAttendanceQueryDto {
  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  declare dateTo: string;
}
