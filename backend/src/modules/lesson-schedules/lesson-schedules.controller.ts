import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';

import { LessonSchedulesService } from './lesson-schedules.service';
import { CreateLessonScheduleDto } from './dto/create-lesson-schedule.dto';
import { ListLessonSchedulesDto } from './dto/list-lesson-schedules.dto';
import { CancelLessonScheduleDto } from './dto/cancel-lesson-schedule.dto';
import { UpdateLessonScheduleDto } from './dto/update-lesson-schedule.dto';
import { TeacherLoadQueryDto } from './dto/teacher-load-query.dto';
import { Audit } from '../audit/audit.decorator';

@Controller('lesson-schedules')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.REGION_ADMIN,
  UserRole.DISTRICT_ADMIN,
  UserRole.SCHOOL_ADMIN,
)
export class LessonSchedulesController {
  constructor(private readonly service: LessonSchedulesService) {}

  @Audit('schedule.create', 'schedule')
  @Post()
  create(
    @Body() dto: CreateLessonScheduleDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.service.create(dto, request.authUser);
  }

  /** O‘qituvchilar haftalik yuklamasi: rejadagi va jadvalga qo‘yilgan soatlar. */
  @Get('teacher-load')
  teacherLoad(
    @Query() dto: TeacherLoadQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.service.teacherLoad(dto, request.authUser);
  }

  @Get()
  findAll(
    @Query() dto: ListLessonSchedulesDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.service.findAll(dto, request.authUser);
  }

  @Audit('schedule.delete', 'schedule')
  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Query() dto: CancelLessonScheduleDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.service.remove(id, dto.effectiveDate, request.authUser);
  }

  @Audit('schedule.update', 'schedule')
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateLessonScheduleDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.service.update(id, dto, request.authUser);
  }
}
