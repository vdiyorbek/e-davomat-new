import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PersonAutoSyncRequest } from './person-auto-sync-request.entity';
import { PersonAutoSyncRequestsService } from './person-auto-sync-requests.service';

/**
 * Yengil modul: rasm va a’zolik xizmatlari faqat shuni import qiladi,
 * terminal/navbat kodiga bog‘lanmaydi.
 */
@Module({
  imports: [TypeOrmModule.forFeature([PersonAutoSyncRequest])],
  providers: [PersonAutoSyncRequestsService],
  exports: [PersonAutoSyncRequestsService],
})
export class PersonAutoSyncRequestsModule {}
