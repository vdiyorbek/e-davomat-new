import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
  Header,
  HttpCode,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  Patch,
  Put,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { Person } from './person.entity';
import { PersonsService } from './persons.service';
import type { PersonsPage } from './persons.service';
import { CreatePersonDto } from './dto/create-person.dto';
import { GetPersonsQueryDto } from './dto/get-persons-query.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PersonPhotosService } from './person-photos.service';
import { UpdatePersonDto } from './dto/update-person.dto';
import { SaveGuardiansDto } from './dto/save-guardians.dto';
import { PersonGuardiansService } from './person-guardians.service';
import { Audit } from '../audit/audit.decorator';

@Controller('persons')
@Roles(UserRole.SUPER_ADMIN)
export class PersonsController {
  constructor(
    private readonly personsService: PersonsService,
    private readonly personPhotosService: PersonPhotosService,
    private readonly guardiansService: PersonGuardiansService,
  ) {}

  @Audit('person.create', 'person')
  @Post()
  create(@Body() dto: CreatePersonDto): Promise<Person> {
    return this.personsService.create(dto);
  }

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  findAll(
    @Query() query: GetPersonsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonsPage> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.personsService.findAll(query, user);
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
  ): Promise<Person> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.personsService.findOne(id, user);
  }

  @Audit('person.photo', 'person')
  @Post(':id/photo')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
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
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ id: number; photoUrl: string }> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.personPhotosService.upload(id, file, user);
  }

  @Get(':id/photo')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Roles(
    UserRole.USER,
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  async getPhoto(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ): Promise<StreamableFile> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    const buffer = await this.personPhotosService.read(id, user);

    return new StreamableFile(buffer, {
      type: 'image/jpeg',
      disposition: 'inline',
      length: buffer.length,
    });
  }

  /** Ota-ona ma‘lumoti (familiya, ism, otasining ismi, telefon). */
  @Get(':id/guardians')
  @Header('Cache-Control', 'private, no-store')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  getGuardians(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.guardiansService.get(id, user);
  }

  @Audit('person.guardians', 'person')
  @Put(':id/guardians')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  saveGuardians(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveGuardiansDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const user = request.authUser;
    if (!user) throw new UnauthorizedException();
    return this.guardiansService.save(id, dto, user);
  }

  @Audit('person.update', 'person')
  @Patch(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.REGION_ADMIN,
    UserRole.DISTRICT_ADMIN,
    UserRole.SCHOOL_ADMIN,
  )
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePersonDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<Person> {
    const user = request.authUser;

    if (!user) {
      throw new UnauthorizedException();
    }

    return this.personsService.update(id, dto, user);
  }
}
