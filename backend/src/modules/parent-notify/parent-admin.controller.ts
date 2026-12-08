import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';

import type { Response } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { ParentAdminService } from './parent-admin.service';
import { ParentChildrenAdminService } from './parent-children-admin.service';
import { ParentKeyboardSweepService } from './parent-keyboard-sweep.service';
import { ParentFeedbackService } from './parent-feedback.service';
import { ParentBlockedRecheckService } from './parent-blocked-recheck.service';
import { ParentDiagnoseService } from './parent-diagnose.service';
import { ParentBillingAdminService } from './parent-billing-admin.service';
import { ParentBillingService } from './parent-billing.service';
import { ParentBroadcastService } from './parent-broadcast.service';
import { ParentBroadcastTemplatesService } from './parent-broadcast-templates.service';
import { MAX_ATTACHMENT_BYTES } from './parent-broadcast-attachment';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { TelegramConfigService } from './telegram-config.service';
import { Audit } from '../audit/audit.decorator';

/** E’lon yuborish va «o‘zimga sinov» uchun bitta fayl (xotirada), matn maydonlari JSON qator bo‘lib keladi. */
const BROADCAST_UPLOAD = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_ATTACHMENT_BYTES,
    files: 1,
    fields: 8,
    parts: 10,
    fieldSize: 64 * 1024,
  },
});

@Controller('parent-notify')
@Roles(UserRole.SUPER_ADMIN)
export class ParentAdminController {
  constructor(
    private readonly service: ParentAdminService,
    private readonly config: TelegramConfigService,
    private readonly broadcasts: ParentBroadcastService,
    private readonly broadcastTemplates: ParentBroadcastTemplatesService,
    private readonly billing: ParentBillingService,
    private readonly billingAdmin: ParentBillingAdminService,
    private readonly diagnose: ParentDiagnoseService,
    private readonly recheck: ParentBlockedRecheckService,
    private readonly feedback: ParentFeedbackService,
    private readonly parentChildren: ParentChildrenAdminService,
    private readonly keyboardSweep: ParentKeyboardSweepService,
  ) {}

  @Get('config')
  @Header('Cache-Control', 'private, no-store')
  getConfig() {
    return this.config.view();
  }

  @Audit('telegram.config', 'telegram')
  @Put('config')
  saveConfig(
    @Body()
    body: { token?: unknown; publicUrl?: unknown; regenerateSecret?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.config.save(body ?? {}, user.id);
  }

  @Audit('telegram.token_remove', 'telegram')
  @Delete('config/token')
  clearToken(@Req() request: AuthenticatedRequest) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.config.clearToken(user.id);
  }

  @Get('status')
  @Header('Cache-Control', 'private, no-store')
  status() {
    return this.service.status();
  }

  @Audit('telegram.webhook', 'telegram')
  @Post('webhook/setup')
  @HttpCode(200)
  setup() {
    return this.service.setupWebhook();
  }

  /** «Bloklagan» ota-onalarni jimgina qayta tekshirish (orqa fonda) va uning holati. */
  @Audit('parent.recheck_blocked', 'parent_link')
  @Post('bot/recheck-blocked')
  @HttpCode(200)
  recheckBlocked() {
    return this.recheck.start();
  }

  @Get('bot/recheck-blocked')
  @Header('Cache-Control', 'private, no-store')
  recheckBlockedStatus() {
    return this.recheck.status();
  }

  /** Maktab bo‘yicha xabar yuborish zanjiri diagnostikasi. */
  @Get('diagnose/school/:schoolId')
  @Header('Cache-Control', 'private, no-store')
  diagnoseSchool(@Param('schoolId', ParseIntPipe) schoolId: number) {
    return this.diagnose.school(schoolId);
  }

  /** O‘quvchi (PINFL) bo‘yicha: nima uchun ota-onasiga xabar kelmadi. */
  @Get('diagnose/student')
  @Header('Cache-Control', 'private, no-store')
  diagnoseStudent(@Query('pnfl') pnfl: string | undefined) {
    return this.diagnose.student(pnfl ?? '');
  }

  /** Ota-onalarning takliflari va murojaatlari (faqat bosh administrator) va ularga javob. */
  @Get('feedback')
  @Header('Cache-Control', 'private, no-store')
  feedbackList(@Query() query: Record<string, unknown>) {
    return this.feedback.adminList(query);
  }

  @Post('feedback/:id/read')
  @HttpCode(200)
  feedbackRead(@Param('id', ParseIntPipe) id: number) {
    return this.feedback.adminRead(id);
  }

  @Audit('parent.feedback_reply', 'parent_feedback')
  @Post('feedback/:id/reply')
  @HttpCode(200)
  feedbackReply(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { text?: unknown; status?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.feedback.adminReply(id, body, request.authUser.id);
  }

  /** Eski pastki klaviaturalarni tozalash holati (fon vazifasi). */
  @Get('bot/keyboard-sweep')
  @Header('Cache-Control', 'private, no-store')
  keyboardSweepStatus() {
    return this.keyboardSweep.status();
  }

  @Audit('telegram.keyboard_sweep', 'telegram')
  @Post('bot/keyboard-sweep')
  @HttpCode(202)
  startKeyboardSweep() {
    return this.keyboardSweep.start();
  }

  @Get('link-requests')
  @Header('Cache-Control', 'private, no-store')
  linkRequests(@Query('status') status?: string, @Query('page') page?: string) {
    return this.parentChildren.listRequests(status, page);
  }

  @Audit('parent.link_request_approve', 'parent_link')
  @Post('link-requests/:id/approve')
  @HttpCode(200)
  approveLinkRequest(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { note?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.approveRequest(
      id,
      body ?? {},
      request.authUser.id,
    );
  }

  @Audit('parent.link_request_reject', 'parent_link')
  @Post('link-requests/:id/reject')
  @HttpCode(200)
  rejectLinkRequest(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { note?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.rejectRequest(
      id,
      body ?? {},
      request.authUser.id,
    );
  }

  @Get('parents/search')
  @Header('Cache-Control', 'private, no-store')
  searchParents(
    @Query('q') q?: string,
    @Query('source') source?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.parentChildren.search({ q, source, page, limit });
  }

  @Get('parents/students')
  @Header('Cache-Control', 'private, no-store')
  findStudents(@Query('q') q?: string) {
    return this.parentChildren.findStudents(q);
  }

  @Get('parents/:linkId')
  @Header('Cache-Control', 'private, no-store')
  parentDetail(@Param('linkId', ParseIntPipe) linkId: number) {
    return this.parentChildren.detail(linkId);
  }

  @Audit('parent.child_detach', 'parent_link')
  @Post('parents/:linkId/children/:personId/detach')
  @HttpCode(200)
  detachChild(
    @Param('linkId', ParseIntPipe) linkId: number,
    @Param('personId', ParseIntPipe) personId: number,
    @Body()
    body: { mode?: unknown; force?: unknown; note?: unknown; notify?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.detach(
      linkId,
      personId,
      body ?? {},
      request.authUser.id,
    );
  }

  @Audit('parent.child_unhide', 'parent_link')
  @Post('parents/:linkId/children/:personId/unhide')
  @HttpCode(200)
  unhideChild(
    @Param('linkId', ParseIntPipe) linkId: number,
    @Param('personId', ParseIntPipe) personId: number,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.unhide(linkId, personId, request.authUser.id);
  }

  @Audit('parent.child_attach', 'parent_link')
  @Post('parents/:linkId/children')
  @HttpCode(200)
  attachChild(
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body()
    body: {
      personId?: unknown;
      relation?: unknown;
      note?: unknown;
      replace?: unknown;
    },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.attach(linkId, body ?? {}, request.authUser.id);
  }

  @Audit('parent.unlink', 'parent_link')
  @Post('parents/:linkId/unlink')
  @HttpCode(200)
  unlinkParent(
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body() body: { note?: unknown; notify?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.parentChildren.unlink(linkId, body ?? {}, request.authUser.id);
  }

  @Get('face-attempts')
  @Header('Cache-Control', 'private, no-store')
  faceAttempts(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.service.faceAttempts(page, limit);
  }

  @Get('schools')
  @Header('Cache-Control', 'private, no-store')
  schools() {
    return this.service.schools();
  }

  @Audit('parent.schools_enable_all', 'parent_school')
  @Post('schools/enable-all')
  @HttpCode(200)
  enableAll() {
    return this.service.enableAllSchools();
  }

  @Audit('parent.school_update', 'parent_school')
  @Put('schools/:schoolId')
  saveSchool(
    @Param('schoolId', ParseIntPipe) schoolId: number,
    @Body()
    body: { enabled?: unknown; absentTime?: unknown; graceMinutes?: unknown },
  ) {
    return this.service.saveSchool(schoolId, body ?? {});
  }

  @Get('broadcasts')
  @Header('Cache-Control', 'private, no-store')
  listBroadcasts(
    @Query('limit') limit?: string,
    @Query('scheduled') scheduled?: string,
  ) {
    return this.broadcasts.list(
      Math.min(Math.max(Number(limit) || 10, 1), 100),
      undefined,
      scheduled === '1',
    );
  }

  /** Yuborishdan oldin: nechta ota-ona qabul qiladi. */
  @Post('broadcasts/preview')
  @HttpCode(200)
  previewBroadcast(@Body() body: { audience?: unknown }) {
    return this.broadcasts.preview(body?.audience);
  }

  @Audit('parent.broadcast_create', 'broadcast')
  @Post('broadcasts')
  @HttpCode(201)
  @UseInterceptors(BROADCAST_UPLOAD)
  createBroadcast(
    @Body()
    body: {
      type?: unknown;
      texts?: unknown;
      audience?: unknown;
      button?: unknown;
      protectContent?: unknown;
      /** Rejalashtirilgan yuborish vaqti (ISO, vaqt zonasi bilan); bo‘sh bo‘lsa — darhol. */
      sendAt?: unknown;
    },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.broadcasts.create(request.authUser.id, body ?? {}, file);
  }

  /** Sinov paneli: bot sozlanganmi va administratorning Telegrami ulanganmi (kimga ketishi). */
  @Get('broadcasts/test-target')
  @Header('Cache-Control', 'private, no-store')
  testBroadcastTarget(@Req() request: AuthenticatedRequest) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.broadcasts.testTarget(request.authUser.id);
  }

  /** «O‘zimga sinov»: e’lon ota-onalarga yuborilmaydi — faqat administratorning ulangan Telegram hisobiga. */
  @Audit('parent.broadcast_test', 'broadcast')
  @Post('broadcasts/test')
  @HttpCode(200)
  @UseInterceptors(BROADCAST_UPLOAD)
  testBroadcast(
    @Body()
    body: {
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
      language?: unknown;
    },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.broadcasts.sendTest(request.authUser.id, body ?? {}, file);
  }

  @Audit('parent.broadcast_cancel', 'broadcast')
  @Post('broadcasts/:id/cancel')
  @HttpCode(200)
  cancelBroadcast(@Param('id', ParseIntPipe) id: number) {
    return this.broadcasts.cancel(id);
  }

  /** E’lon shablonlari: ro‘yxat (qisqa), bittasi (to‘liq), saqlash, yangilash va o‘chirish. */
  @Get('broadcast-templates')
  @Header('Cache-Control', 'private, no-store')
  listBroadcastTemplates() {
    return this.broadcastTemplates.list();
  }

  @Get('broadcast-templates/:id')
  @Header('Cache-Control', 'private, no-store')
  getBroadcastTemplate(@Param('id', ParseIntPipe) id: number) {
    return this.broadcastTemplates.get(id);
  }

  @Audit('parent.broadcast_template_save', 'broadcast_template')
  @Post('broadcast-templates')
  @HttpCode(201)
  createBroadcastTemplate(
    @Body()
    body: {
      name?: unknown;
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
    },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.broadcastTemplates.create(request.authUser.id, body ?? {});
  }

  @Audit('parent.broadcast_template_save', 'broadcast_template')
  @Put('broadcast-templates/:id')
  updateBroadcastTemplate(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      name?: unknown;
      type?: unknown;
      texts?: unknown;
      button?: unknown;
      protectContent?: unknown;
    },
  ) {
    return this.broadcastTemplates.update(id, body ?? {});
  }

  @Audit('parent.broadcast_template_delete', 'broadcast_template')
  @Delete('broadcast-templates/:id')
  @HttpCode(200)
  deleteBroadcastTemplate(@Param('id', ParseIntPipe) id: number) {
    return this.broadcastTemplates.remove(id);
  }

  @Get('billing')
  @Header('Cache-Control', 'private, no-store')
  billingView() {
    return this.billing.adminView();
  }

  @Get('billing/overview')
  @Header('Cache-Control', 'private, no-store')
  billingOverview() {
    return this.billingAdmin.overview();
  }

  @Get('billing/payments')
  @Header('Cache-Control', 'private, no-store')
  billingPayments(@Query() query: Record<string, unknown>) {
    return this.billingAdmin.payments(query);
  }

  @Get('billing/schools')
  @Header('Cache-Control', 'private, no-store')
  billingSchools(@Query('q') q?: string) {
    return this.billingAdmin.schools(q);
  }

  @Get('billing/parents')
  @Header('Cache-Control', 'private, no-store')
  billingParents(
    @Query()
    query: {
      page?: string;
      limit?: string;
      filter?: string;
      schoolId?: string;
      q?: string;
    },
  ) {
    return this.billingAdmin.parents(query);
  }

  @Audit('billing.grant', 'parent_link')
  @Post('billing/parents/:linkId/grant')
  @HttpCode(200)
  billingGrant(
    @Param('linkId', ParseIntPipe) linkId: number,
    @Body() body: { days?: unknown },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.billingAdmin.grant(linkId, body?.days, request.authUser.id);
  }

  @Audit('billing.settings', 'billing')
  @Put('billing')
  saveBilling(
    @Body()
    body: {
      enabled?: unknown;
      providerToken?: unknown;
      clearToken?: unknown;
      monthPrice?: unknown;
      yearPrice?: unknown;
      freeLimit?: unknown;
      supportContact?: unknown;
    },
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.billing.saveConfig(body ?? {}, request.authUser.id);
  }

  @Get('messages/:id/photo')
  async messagePhoto(
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) response: Response,
  ) {
    const photo = await this.service.messagePhoto(id);
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(photo, { type: 'image/jpeg' });
  }

  @Get('messages/overview')
  @Header('Cache-Control', 'private, no-store')
  messagesOverview(@Query() query: Record<string, unknown>) {
    return this.service.messagesOverview(query);
  }

  @Get('messages')
  @Header('Cache-Control', 'private, no-store')
  messages(@Query() query: Record<string, unknown>) {
    return this.service.messages(query);
  }
}
