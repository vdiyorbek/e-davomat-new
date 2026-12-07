import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UnauthorizedException,
  Param,
  ParseIntPipe,
  Patch,
  Put,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { School } from './school.entity';
import { SchoolsService } from './schools.service';
import { CreateSchoolDto } from './dto/create-school.dto';
import { GetSchoolsQueryDto } from './dto/get-schools-query.dto';
import { UpdateSchoolDto } from './dto/update-school.dto';
import { SchoolLocationDto } from './dto/school-location.dto';
import { GetSchoolsPageQueryDto } from './dto/get-schools-page-query.dto';
import { Audit } from '../audit/audit.decorator';

@Controller('schools')
@Roles(UserRole.SUPER_ADMIN)
export class SchoolsController {
  constructor(private readonly schoolsService: SchoolsService) {}

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findAll(
    @Query() query: GetSchoolsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<School[]> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.schoolsService.findAll(query, user);
  }

  /** Sahifalangan ro‘yxat: /schools sahifasi uchun. */
  @Get('page')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findPage(
    @Query() query: GetSchoolsPageQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.schoolsService.findPage(query, user);
  }

  /**
   * Maktab lokatsiyasi (xaritada ko‘rsatish uchun). Har administrator faqat o‘z
   * doirasidagi maktablarniki: maktab — o‘zinikini, tuman/viloyat — hududinikini.
   */
  @Audit('school.location', 'school')
  @Put(':id/location')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  setLocation(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SchoolLocationDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.schoolsService.setLocation(id, dto, user);
  }

  @Audit('school.create', 'school')
  @Post()
  create(@Body() dto: CreateSchoolDto): Promise<School> {
    return this.schoolsService.create(dto);
  }

  @Audit('school.update', 'school')
  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSchoolDto,
  ): Promise<School> {
    return this.schoolsService.update(id, dto);
  }
}
