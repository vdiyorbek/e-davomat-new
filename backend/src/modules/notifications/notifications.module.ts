import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Notification } from './notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { TelegramApiService } from '../parent-notify/telegram-api.service';
import { TelegramNotifier } from './telegram-notifier.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Notification])],
  controllers: [NotificationsController],
  providers: [NotificationsService, TelegramNotifier, TelegramApiService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
