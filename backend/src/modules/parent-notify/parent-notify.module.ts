import { Global, Module } from '@nestjs/common';

import { RedisModule } from '../../redis/redis.module';
import { AttendanceCalendarModule } from '../attendance-calendar/attendance-calendar.module';
import { PersonsModule } from '../persons/persons.module';
import { DailyAttendanceModule } from '../daily-attendance/daily-attendance.module';
import { ParentAbsentJob } from './parent-absent.service';
import { ParentBlockedRecheckService } from './parent-blocked-recheck.service';
import { ParentAdminController } from './parent-admin.controller';
import { ParentAdminService } from './parent-admin.service';
import { ParentChildrenAdminService } from './parent-children-admin.service';
import { ParentLinkRequestExpiryJob } from './parent-link-request-expiry.job';
import { ParentKeyboardSweepService } from './parent-keyboard-sweep.service';
import { ParentApiController } from './parent-api.controller';
import { ParentApiService } from './parent-api.service';
import { ParentBillingAdminService } from './parent-billing-admin.service';
import { ParentBillingService } from './parent-billing.service';
import { ParentBotService } from './parent-bot.service';
import { ParentBroadcastReportService } from './parent-broadcast-report.service';
import { ParentBroadcastReleaseJob } from './parent-broadcast-release.job';
import { ParentBroadcastService } from './parent-broadcast.service';
import { ParentBroadcastTemplatesService } from './parent-broadcast-templates.service';
import { ParentCardService } from './parent-card.service';
import { ParentEntryHealthService } from './parent-entry-health.service';
import { ParentEventWatcher } from './parent-event-watcher.service';
import { ParentNotifyService } from './parent-notify.service';
import { ParentMessageExportService } from './parent-message-export.service';
import { ParentSenderService } from './parent-sender.service';
import { TerminalCryptoService } from '../terminals/terminal-crypto.service';
import { ParentDiagnoseService } from './parent-diagnose.service';
import { TelegramConfigService } from './telegram-config.service';
import { TelegramApiService } from './telegram-api.service';
import { TelegramInitDataGuard } from './telegram-init-data.guard';
import { TelegramWebhookController } from './telegram-webhook.controller';

import { AuthModule } from '../auth/auth.module';
import { FaceMatchService } from './face-match.service';
import { ParentFeedbackService } from './parent-feedback.service';
import { ParentClickController } from './parent-click.controller';
import { ParentClickService } from './parent-click.service';
import { AttendanceExcusesModule } from '../attendance-excuses/attendance-excuses.module';

/** Ota-onalarga Telegram orqali xabar va Mini App. Global: ariza xizmati to‘g‘ridan-to‘g‘ri ishlata oladi. */
@Global()
@Module({
  imports: [
    AuthModule,
    RedisModule,
    DailyAttendanceModule,
    AttendanceCalendarModule,
    PersonsModule,
    AttendanceExcusesModule,
  ],
  controllers: [
    ParentClickController,
    ParentApiController,
    ParentAdminController,
    TelegramWebhookController,
  ],
  providers: [
    TerminalCryptoService,
    ParentDiagnoseService,
    TelegramConfigService,
    TelegramApiService,
    TelegramInitDataGuard,
    ParentNotifyService,
    ParentSenderService,
    ParentMessageExportService,
    ParentBotService,
    ParentEventWatcher,
    ParentAbsentJob,
    ParentBlockedRecheckService,
    FaceMatchService,
    ParentFeedbackService,
    ParentApiService,
    ParentAdminService,
    ParentChildrenAdminService,
    ParentLinkRequestExpiryJob,
    ParentKeyboardSweepService,
    ParentBroadcastService,
    ParentBroadcastReleaseJob,
    ParentBroadcastReportService,
    ParentBroadcastTemplatesService,
    ParentCardService,
    ParentBillingService,
    ParentClickService,
    ParentBillingAdminService,
    ParentEntryHealthService,
  ],
  exports: [
    ParentNotifyService,
    TelegramApiService,
    ParentMessageExportService,
  ],
})
export class ParentNotifyModule {}
