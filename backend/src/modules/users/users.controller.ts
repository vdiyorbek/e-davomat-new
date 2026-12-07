import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Get,
  Query,
  UnauthorizedException,
  Req,
  Delete,
  HttpCode,
  ParseUUIDPipe,
  Res,
  BadRequestException,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  Header,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { UserPhotosService } from './user-photos.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserAccessDto } from './dto/update-user-access.dto';
import { UserRole } from './enums/user-role.enum';
import { UsersService } from './users.service';
import { UsersBulkService } from './users-bulk.service';
import { SessionsService } from '../auth/sessions.service';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { GetUsersQueryDto } from './dto/get-users-query.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { BulkUsersDto } from './dto/bulk-users.dto';
import { Audit } from '../audit/audit.decorator';

@Controller('users')
@Roles(UserRole.SUPER_ADMIN)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly userPhotosService: UserPhotosService,
    private readonly bulkService: UsersBulkService,
    private readonly sessions: SessionsService,
  ) {}

  @Audit('user.create', 'user')
  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  create(@Body() dto: CreateUserDto, @Req() request: AuthenticatedRequest) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.create(dto, currentUser);
  }

  @Audit('user.access', 'user')
  @Patch(':id/access')
  @Roles(UserRole.SUPER_ADMIN, UserRole.REGION_ADMIN, UserRole.DISTRICT_ADMIN)
  updateAccess(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserAccessDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.updateAccess(id, dto, currentUser);
  }

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findAll(
    @Query() query: GetUsersQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.findAll(query, currentUser);
  }

  @Get('stats')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  stats(@Req() request: AuthenticatedRequest) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.stats(currentUser);
  }

  /** Joriy filtr bo‘yicha ro‘yxatni Excelga yuklash. */
  @Audit('user.export', 'user')
  @Get('export')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportExcel(
    @Query() query: GetUsersQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) throw new UnauthorizedException();
    await this.bulkService.exportExcel(query, request.authUser, response);
  }

  @Get('import-template')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async importTemplate(@Res() response: Response): Promise<void> {
    await this.bulkService.template(response);
  }

  /** Excel fayldan ko‘p foydalanuvchi qo‘shish (`dryRun=true` — faqat tekshirish). */
  @Audit('user.import', 'user')
  @Post('import')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    }),
  )
  importExcel(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Query('dryRun') dryRun: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) throw new UnauthorizedException();
    if (!file) throw new BadRequestException('Excel (.xlsx) faylni yuklang');
    return this.bulkService.importExcel(
      file.buffer,
      dryRun === 'true',
      request.authUser,
    );
  }

  /** Tanlangan foydalanuvchilar uchun ommaviy amal (faqat bosh admin). */
  @Audit('user.bulk', 'user')
  @Post('bulk')
  @HttpCode(200)
  bulk(@Body() body: BulkUsersDto, @Req() request: AuthenticatedRequest) {
    if (!request.authUser) throw new UnauthorizedException();
    return this.bulkService.bulk(body.action, body.ids, request.authUser);
  }

  @Get(':id/sessions')
  @Header('Cache-Control', 'private, no-store')
  listSessions(@Param('id', ParseIntPipe) id: number) {
    return this.sessions.list(id);
  }

  @Audit('user.sessions_revoke', 'user')
  @Delete(':id/sessions')
  async revokeAllSessions(@Param('id', ParseIntPipe) id: number) {
    return { revoked: await this.sessions.revokeAll(id) };
  }

  @Audit('user.session_revoke', 'user')
  @Delete(':id/sessions/:sessionId')
  @HttpCode(204)
  async revokeSession(
    @Param('id', ParseIntPipe) id: number,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ): Promise<void> {
    await this.sessions.revoke(id, sessionId);
  }

  @Get(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.findOne(id, currentUser);
  }

  @Audit('user.update', 'user')
  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.update(id, dto, currentUser);
  }

  /** Parolni tiklash: tasodifiy vaqtinchalik parol bir marta ko‘rsatiladi. */
  @Audit('user.password_reset', 'user')
  @Post(':id/reset-password')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  resetPassword(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.resetPassword(id, currentUser);
  }

  @Audit('user.block', 'user')
  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const currentUser = request.authUser;

    if (!currentUser) {
      throw new UnauthorizedException();
    }

    return this.usersService.remove(id, currentUser);
  }

  @Post(':id/photo')
  @Roles(...Object.values(UserRole))
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
        fields: 0,
        parts: 1,
      },
    }),
  )
  uploadPhoto(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const actor = request.authUser;

    if (!actor) {
      throw new UnauthorizedException();
    }

    return this.userPhotosService.upload(id, actor, file);
  }

  @Get(':id/photo')
  @Roles(...Object.values(UserRole))
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getPhoto(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ): Promise<StreamableFile> {
    const actor = request.authUser;

    if (!actor) {
      throw new UnauthorizedException();
    }

    const buffer = await this.userPhotosService.read(id, actor);

    return new StreamableFile(buffer, {
      type: 'image/jpeg',
      disposition: 'inline',
      length: buffer.length,
    });
  }

  @Delete(':id/photo')
  @Roles(...Object.values(UserRole))
  @Header('Cache-Control', 'no-store')
  removePhoto(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const actor = request.authUser;

    if (!actor) {
      throw new UnauthorizedException();
    }

    return this.userPhotosService.remove(id, actor);
  }
}
