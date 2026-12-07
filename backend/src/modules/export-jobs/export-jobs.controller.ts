import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { CreateExportJobDto } from './dto/create-export-job.dto';
import { ExportJobsService } from './export-jobs.service';

@Controller('export-jobs')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.REGION_ADMIN,
  UserRole.DISTRICT_ADMIN,
  UserRole.SCHOOL_ADMIN,
)
export class ExportJobsController {
  constructor(private readonly service: ExportJobsService) {}

  private user(request: AuthenticatedRequest) {
    if (!request.authUser) throw new UnauthorizedException();
    return request.authUser;
  }

  @Audit('export.create', 'export')
  @Post()
  create(
    @Body() dto: CreateExportJobDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.create(this.user(request), dto);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthenticatedRequest) {
    return this.service.list(this.user(request));
  }

  /** Ota-onalarga xabarlar jurnalini Excelga yuklash (orqa fonda) — faqat bosh admin. */
  @Roles(UserRole.SUPER_ADMIN)
  @Audit('export.parent_messages', 'export')
  @Post('parent-messages')
  createMessages(
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.createMessages(this.user(request), body ?? {});
  }

  @Roles(UserRole.SUPER_ADMIN)
  @Get('parent-messages')
  @Header('Cache-Control', 'private, no-store')
  listMessages(@Req() request: AuthenticatedRequest) {
    return this.service.list(this.user(request), 'messages');
  }

  @Audit('export.download', 'export')
  @Get(':id/download')
  async download(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.service.open(id, this.user(request));
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/[^\w.-]/g, '_')}"`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.stream, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      length: file.size,
    });
  }

  @Audit('export.delete', 'export')
  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.service.remove(id, this.user(request));
  }
}
