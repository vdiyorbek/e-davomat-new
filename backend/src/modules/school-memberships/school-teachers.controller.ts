import {
  Body,
  Controller,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import { Audit } from '../audit/audit.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';

import { CreateSchoolTeacherDto } from './dto/create-school-teacher.dto';
import { SchoolTeachersService } from './school-teachers.service';
import type { CreatedSchoolTeacher } from './school-teachers.service';

@Controller('school-teachers')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.REGION_ADMIN,
  UserRole.DISTRICT_ADMIN,
  UserRole.SCHOOL_ADMIN,
)
export class SchoolTeachersController {
  constructor(private readonly teachersService: SchoolTeachersService) {}

  @Audit('teacher.create', 'teacher')
  @Post()
  create(
    @Body() dto: CreateSchoolTeacherDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<CreatedSchoolTeacher> {
    const user = request.authUser;
    if (!user) {
      throw new UnauthorizedException();
    }
    return this.teachersService.create(dto, user);
  }
}
