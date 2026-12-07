import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { DailyAttendanceModule } from '../daily-attendance/daily-attendance.module';
import { EXPORT_QUEUE } from './export-jobs.constants';
import { ExportJobsController } from './export-jobs.controller';
import { ExportJobsProcessor } from './export-jobs.processor';
import { ExportJobsService } from './export-jobs.service';

@Module({
  imports: [
    DailyAttendanceModule,
    BullModule.registerQueue({ name: EXPORT_QUEUE }),
  ],
  controllers: [ExportJobsController],
  providers: [ExportJobsService, ExportJobsProcessor],
})
export class ExportJobsModule {}
