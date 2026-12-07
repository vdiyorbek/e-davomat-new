import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UnauthorizedException,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { DailyAttendanceExportService } from './daily-attendance-export.service';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';

import { DailyAttendanceService } from './daily-attendance.service';
import { DailyAttendanceReadService } from './daily-attendance-read.service';
import { MembershipType } from '../school-memberships/school-membership.entity';
import { RebuildDailyAttendanceDto } from './dto/rebuild-daily-attendance.dto';
import { GetDailyAttendanceQueryDto } from './dto/get-daily-attendance-query.dto';
import { GetAttendanceSummaryQueryDto } from './dto/get-attendance-summary-query.dto';
import { DailyAttendanceSummaryService } from './daily-attendance-summary.service';
import { DailyAttendancePersonService } from './daily-attendance-person.service';
import { DailyAttendancePeriodService } from './daily-attendance-period.service';
import { GetAttendancePeriodQueryDto } from './dto/get-attendance-period-query.dto';
import { GetPersonAttendanceQueryDto } from './dto/get-person-attendance-query.dto';
import { Audit } from '../audit/audit.decorator';

@Controller('daily-attendance')
@Roles(UserRole.SUPER_ADMIN)
export class DailyAttendanceController {
  constructor(
    private readonly dailyAttendanceService: DailyAttendanceService,
    private readonly dailyAttendanceReadService: DailyAttendanceReadService,
    private readonly exportService: DailyAttendanceExportService,
    private readonly summaryService: DailyAttendanceSummaryService,
    private readonly personService: DailyAttendancePersonService,
    private readonly periodService: DailyAttendancePeriodService,
  ) {}

  @Audit('data.rebuild', 'data')
  @Post('rebuild')
  @HttpCode(200)
  rebuild(@Body() dto: RebuildDailyAttendanceDto) {
    return this.dailyAttendanceService.rebuild(dto);
  }

  /** Hududlar kesimida davomat: viloyat → tuman → maktab → sinf. */
  @Get('summary')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  summary(
    @Query() query: GetAttendanceSummaryQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.summaryService.summary(query, request.authUser);
  }

  /** Bitta shaxsning davr bo‘yicha davomati va shaxsiy ma’lumotlari. */
  @Get('person-history')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  personHistory(
    @Query() query: GetPersonAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.personService.history(query, request.authUser);
  }

  @Get('students/export')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportStudentsExcel(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    await this.exportService.exportExcel(query, request.authUser, response, {
      membershipType: MembershipType.STUDENT,
      filenamePrefix: 'oquvchilar-davomat',
    });
  }

  @Get('students/period/export')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportStudentsPeriod(
    @Query() query: GetAttendancePeriodQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    await this.periodService.exportExcel(
      query,
      request.authUser,
      response,
      MembershipType.STUDENT,
      'oquvchilar',
    );
  }

  @Get('students/period')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  studentsPeriod(
    @Query() query: GetAttendancePeriodQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.periodService.summarize(
      query,
      request.authUser,
      MembershipType.STUDENT,
    );
  }

  @Get('students')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findStudents(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.dailyAttendanceReadService.findAll(
      query,
      request.authUser,
      MembershipType.STUDENT,
    );
  }

  @Get('teachers/export')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportTeachersExcel(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    await this.exportService.exportExcel(query, request.authUser, response, {
      membershipType: MembershipType.TEACHER,
      filenamePrefix: 'oqituvchilar-davomat',
    });
  }

  @Get('teachers/period/export')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportTeachersPeriod(
    @Query() query: GetAttendancePeriodQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    await this.periodService.exportExcel(
      query,
      request.authUser,
      response,
      MembershipType.TEACHER,
      'oqituvchilar',
    );
  }

  @Get('teachers/period')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  teachersPeriod(
    @Query() query: GetAttendancePeriodQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.periodService.summarize(
      query,
      request.authUser,
      MembershipType.TEACHER,
    );
  }

  @Get('teachers')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findTeachers(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.dailyAttendanceReadService.findAll(
      query,
      request.authUser,
      MembershipType.TEACHER,
    );
  }

  @Get('export')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async exportExcel(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    await this.exportService.exportExcel(query, request.authUser, response);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findAll(
    @Query() query: GetDailyAttendanceQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    return this.dailyAttendanceReadService.findAll(query, request.authUser);
  }

  @Get(':id/photos/:direction')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async photo(
    @Param('id') id: string,
    @Param('direction') direction: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<StreamableFile> {
    if (!request.authUser) {
      throw new UnauthorizedException();
    }

    const buffer = await this.dailyAttendanceReadService.readPhoto(
      id,
      direction,
      request.authUser,
    );

    return new StreamableFile(buffer, {
      type: 'image/jpeg',
      disposition: 'inline',
      length: buffer.length,
    });
  }
}
