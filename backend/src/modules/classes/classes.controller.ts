import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { GetClassesPageQueryDto } from './dto/get-classes-page-query.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { ClassesService } from './classes.service';
import { CreateSchoolClassDto } from './dto/create-school-class.dto';
import { ListSchoolClassesDto } from './dto/list-school-classes.dto';
import { Req, UnauthorizedException } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UpdateSchoolClassGradeDto } from './dto/update-school-class-grade.dto';
import { UpdateSchoolClassHomeroomDto } from './dto/update-school-class-homeroom.dto';
import { Audit } from '../audit/audit.decorator';

@Controller('classes')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.REGION_ADMIN,
  UserRole.DISTRICT_ADMIN,
  UserRole.SCHOOL_ADMIN,
)
export class ClassesController {
  constructor(private readonly classesService: ClassesService) {}

  @Audit('class.create', 'class')
  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  create(
    @Body() dto: CreateSchoolClassDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.create(dto, user);
  }

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findAll(
    @Query() dto: ListSchoolClassesDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.findAll(dto, user);
  }

  /** Sahifalangan ro‘yxat: /classes sahifasi uchun. */
  @Get('page')
  findPage(
    @Query() query: GetClassesPageQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.findPage(query, user);
  }

  /** Maktabning faol o‘qituvchilari: sinf rahbarini tanlash uchun. */
  @Get('homeroom-teachers')
  homeroomTeachers(
    @Query('schoolId', ParseIntPipe) schoolId: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.homeroomTeachers(schoolId, user);
  }

  @Audit('class.homeroom', 'class')
  @Patch(':id/homeroom')
  updateHomeroom(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSchoolClassHomeroomDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.updateHomeroom(id, dto, user);
  }

  @Audit('class.grade_level', 'class')
  @Patch(':id/grade-level')
  updateGradeLevel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSchoolClassGradeDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.classesService.updateGradeLevel(id, dto, user);
  }
}
