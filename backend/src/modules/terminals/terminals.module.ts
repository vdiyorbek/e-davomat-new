import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TerminalStatusHistoryService } from './terminal-status-history.service';
import { TerminalDiagnosticsService } from './terminal-diagnostics.service';
import { TerminalCompareJobService } from './terminal-compare-job.service';
import { TerminalStatusPeriod } from './terminal-status-period.entity';
import { School } from '../schools/school.entity';
import { Terminal } from './terminal.entity';
import { TerminalPersonSync } from './terminal-person-sync.entity';
import { TerminalCryptoService } from './terminal-crypto.service';
import { TerminalConfigAuditService } from './terminal-config-audit.service';
import { TerminalsService } from './terminals.service';
import { TerminalsController } from './terminals.controller';
import { HikvisionService } from './hikvision.service';
import { HikvisionEventsService } from './hikvision-events.service';
import { HikvisionPhotoService } from './hikvision-photo.service';
import { SchoolMembership } from '../school-memberships/school-membership.entity';
import { TerminalHealthScheduler } from './terminal-health.scheduler';
import { Person } from '../persons/person.entity';
import { PersonSyncService } from './person-sync.service';
import { BulkTerminalManagementController } from './bulk-terminal-management.controller';
import { BulkTerminalStatusController } from './bulk-terminal-status.controller';
import { TerminalPushController } from './terminal-push.controller';
import { TerminalPushCredentialsService } from './terminal-push-credentials.service';
import { RedisModule } from '../../redis/redis.module';
import { FaceAiService } from './faceai.service';
import { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiClockService } from './faceai-clock.service';
import { FaceAiSettingsService } from './faceai-settings.service';
import { FaceAiController } from './faceai.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Terminal,
      School,
      Person,
      SchoolMembership,
      TerminalPersonSync,
      TerminalStatusPeriod,
    ]),
    RedisModule,
  ],
  controllers: [
    TerminalsController,
    BulkTerminalManagementController,
    BulkTerminalStatusController,
    TerminalPushController,
    FaceAiController,
  ],
  providers: [
    TerminalCryptoService,
    TerminalsService,
    TerminalConfigAuditService,
    HikvisionEventsService,
    HikvisionService,
    HikvisionPhotoService,
    PersonSyncService,
    TerminalHealthScheduler,
    TerminalStatusHistoryService,
    TerminalDiagnosticsService,
    TerminalCompareJobService,
    TerminalPushCredentialsService,
    FaceAiService,
    FaceAiSyncService,
    FaceAiClockService,
    FaceAiSettingsService,
  ],
  exports: [
    TerminalCryptoService,
    HikvisionEventsService,
    HikvisionPhotoService,
    PersonSyncService,
    FaceAiService,
    FaceAiSyncService,
  ],
})
export class TerminalsModule {}
