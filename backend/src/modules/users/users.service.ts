import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { isInvalidPhoneInput, normalizeUserPhone } from './user-phone';
import { randomInt } from 'node:crypto';
import { Brackets, DataSource, QueryFailedError } from 'typeorm';
import { hashPassword } from 'src/common/security/password';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  GetUsersQueryDto,
  UserSecurityFilter,
  UserTelegramFilter,
} from './dto/get-users-query.dto';
import { UserRole } from './enums/user-role.enum';
import { User } from './user.entity';
import { Region } from '../regions/region.entity';
import { District } from '../districts/district.entity';
import { School } from '../schools/school.entity';
import { UpdateUserAccessDto } from './dto/update-user-access.dto';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { AuthSession } from '../auth/auth-session.entity';
import { SelectQueryBuilder } from 'typeorm/browser';

// O‘xshash belgilar (0/O, 1/l/I) olib tashlangan: parolni telefonda o‘qib/yozib berish oson.
const PASSWORD_ALPHABET =
  'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generatePassword(length = 14): string {
  let result = '';
  for (let i = 0; i < length; i += 1)
    result += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return result;
}

@Injectable()
export class UsersService {
  constructor(private readonly dataSource: DataSource) {}

  async create(dto: CreateUserDto, currentUser: AuthenticatedUser) {
    if (currentUser.role === UserRole.USER) {
      throw new ForbiddenException('Foydalanuvchi yaratishga ruxsat yo‘q');
    }

    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();
    const middleName = dto.middleName?.trim() || null;

    if (
      firstName.length < 2 ||
      lastName.length < 2 ||
      firstName.length > 100 ||
      lastName.length > 100
    ) {
      throw new BadRequestException('Ism va familiyani to‘g‘ri kiriting');
    }

    // Administrator yaratgan oddiy USER ham uning
    // boshqaruv hududiga biriktiriladi.
    const scope = {
      regionId: null as number | null,
      districtId: null as number | null,
      schoolId: null as number | null,
    };

    switch (currentUser.role) {
      case UserRole.SUPER_ADMIN:
        break;

      case UserRole.REGION_ADMIN:
        if (!currentUser.regionId) {
          throw new ForbiddenException(
            'Administratorga viloyat biriktirilmagan',
          );
        }
        scope.regionId = currentUser.regionId;
        break;

      case UserRole.DISTRICT_ADMIN:
        if (!currentUser.districtId) {
          throw new ForbiddenException('Administratorga tuman biriktirilmagan');
        }
        scope.districtId = currentUser.districtId;
        break;

      case UserRole.SCHOOL_ADMIN:
        if (!currentUser.schoolId) {
          throw new ForbiddenException(
            'Administratorga maktab biriktirilmagan',
          );
        }
        scope.schoolId = currentUser.schoolId;
        break;

      default:
        throw new ForbiddenException('Foydalanuvchi yaratishga ruxsat yo‘q');
    }

    if (isInvalidPhoneInput(dto.phoneNumber)) {
      throw new BadRequestException('Telefon raqami noto‘g‘ri');
    }
    const phone = normalizeUserPhone(dto.phoneNumber);

    const passwordHash = await hashPassword(dto.password);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const existing = await manager.findOneBy(User, {
          login: dto.login,
        });

        if (existing) {
          throw new ConflictException('Ushbu login band');
        }

        const user = manager.create(User, {
          firstName,
          lastName,
          middleName,
          login: dto.login,
          passwordHash,
          mustChangePassword: true,
          role: UserRole.USER,
          isActive: true,
          phoneNumber: phone?.phoneNumber ?? null,
          phoneKey: phone?.phoneKey ?? null,
          ...scope,
        });

        const saved = await manager.save(User, user);

        return {
          id: saved.id,
          firstName: saved.firstName,
          lastName: saved.lastName,
          middleName: saved.middleName,
          login: saved.login,
          role: saved.role,
          isActive: saved.isActive,
          scope: {
            regionId: saved.regionId,
            districtId: saved.districtId,
            schoolId: saved.schoolId,
          },
          createdAt: saved.createdAt,
        };
      });
    } catch (error: unknown) {
      if (error instanceof QueryFailedError) {
        const driverError = error.driverError as {
          code?: string;
        };

        if (driverError.code === 'ER_DUP_ENTRY') {
          throw new ConflictException('Ushbu login band');
        }
      }

      throw error;
    }
  }

  async updateAccess(
    id: number,
    dto: UpdateUserAccessDto,
    currentUser: AuthenticatedUser,
  ) {
    const ranks: Record<UserRole, number> = {
      [UserRole.USER]: 0,
      [UserRole.STUDENT]: 0,
      [UserRole.TEACHER]: 0,
      [UserRole.MAHALLA_INSPECTOR]: 0,
      [UserRole.SCHOOL_ADMIN]: 1,
      [UserRole.DISTRICT_ADMIN]: 2,
      [UserRole.REGION_ADMIN]: 3,
      [UserRole.SUPER_ADMIN]: 4,
    };

    if (ranks[currentUser.role] < 2) {
      throw new ForbiddenException('Vakolatlarni o‘zgartirishga ruxsat yo‘q');
    }

    if (id === currentUser.id || ranks[dto.role] >= ranks[currentUser.role]) {
      throw new ForbiddenException('Ushbu vakolatni berishga ruxsat yo‘q');
    }

    const regionId = dto.regionId ?? null;
    const districtId = dto.districtId ?? null;
    const schoolId = dto.schoolId ?? null;

    const selectedCount =
      Number(regionId !== null) +
      Number(districtId !== null) +
      Number(schoolId !== null);

    const validScope =
      (dto.role === UserRole.USER && selectedCount <= 1) ||
      (dto.role === UserRole.REGION_ADMIN &&
        regionId !== null &&
        selectedCount === 1) ||
      (dto.role === UserRole.DISTRICT_ADMIN &&
        districtId !== null &&
        selectedCount === 1) ||
      (dto.role === UserRole.SCHOOL_ADMIN &&
        schoolId !== null &&
        selectedCount === 1);

    if (!validScope) {
      throw new BadRequestException('Rolga mos hududni tanlang');
    }

    return this.dataSource.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user) {
        throw new NotFoundException('Foydalanuvchi topilmadi');
      }

      if (!user.isActive || ranks[user.role] >= ranks[currentUser.role]) {
        throw new ForbiddenException(
          'Ushbu akkaunt vakolatini o‘zgartira olmaysiz',
        );
      }

      // Hududlarni haqiqiy maktab va tuman orqali aniqlaymiz.
      async function resolveScope(
        rId: number | null,
        dId: number | null,
        sId: number | null,
      ) {
        if (sId !== null) {
          const school = await manager.findOne(School, {
            where: { id: sId },
            relations: { district: true },
          });

          if (!school) {
            throw new NotFoundException('Maktab topilmadi');
          }

          return {
            regionId: school.district.regionId,
            districtId: school.districtId,
          };
        }

        if (dId !== null) {
          const district = await manager.findOneBy(District, {
            id: dId,
          });

          if (!district) {
            throw new NotFoundException('Tuman topilmadi');
          }

          return {
            regionId: district.regionId,
            districtId: district.id,
          };
        }

        if (rId !== null) {
          const region = await manager.findOneBy(Region, {
            id: rId,
          });

          if (!region) {
            throw new NotFoundException('Viloyat topilmadi');
          }

          return {
            regionId: region.id,
            districtId: null,
          };
        }

        return {
          regionId: null,
          districtId: null,
        };
      }

      const previous = await resolveScope(
        user.regionId,
        user.districtId,
        user.schoolId,
      );

      const next = await resolveScope(regionId, districtId, schoolId);

      if (currentUser.role === UserRole.REGION_ADMIN) {
        if (
          !currentUser.regionId ||
          previous.regionId !== currentUser.regionId ||
          next.regionId !== currentUser.regionId
        ) {
          throw new ForbiddenException(
            'Faqat o‘z viloyatingizdagi hisobni boshqarasiz',
          );
        }
      }

      if (currentUser.role === UserRole.DISTRICT_ADMIN) {
        if (
          !currentUser.districtId ||
          previous.districtId !== currentUser.districtId ||
          next.districtId !== currentUser.districtId
        ) {
          throw new ForbiddenException(
            'Faqat o‘z tumaningizdagi hisobni boshqarasiz',
          );
        }
      }

      const changed =
        user.role !== dto.role ||
        user.regionId !== regionId ||
        user.districtId !== districtId ||
        user.schoolId !== schoolId;

      if (changed) {
        user.role = dto.role;
        user.regionId = regionId;
        user.districtId = districtId;
        user.schoolId = schoolId;

        await manager.save(User, user);

        // Vakolat o‘zgarganida eski sessiyalar bekor qilinadi.
        await manager
          .createQueryBuilder()
          .update(AuthSession)
          .set({ revokedAt: new Date() })
          .where('userId = :userId', {
            userId: user.id,
          })
          .andWhere('revokedAt IS NULL')
          .execute();
      }

      return {
        id: user.id,
        login: user.login,
        role: user.role,
        regionId: user.regionId,
        districtId: user.districtId,
        schoolId: user.schoolId,
        message: changed ? 'Vakolat yangilandi' : 'Vakolat o‘zgarmagan',
      };
    });
  }

  /** Xavfsizlik va Telegram filtrlari (ro‘yxat va sonlar uchun bir xil). */
  private applyAccountFilters(
    query: SelectQueryBuilder<User>,
    security?: UserSecurityFilter,
    telegram?: UserTelegramFilter,
  ): void {
    if (security === UserSecurityFilter.NEVER) {
      query.andWhere(
        'NOT EXISTS (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id)',
      );
    } else if (security === UserSecurityFilter.INACTIVE_30) {
      query
        .andWhere(
          'EXISTS (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id)',
        )
        .andWhere(
          `NOT EXISTS (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id
                        AND fs.createdAt > DATE_SUB(NOW(3), INTERVAL 30 DAY))`,
        );
    } else if (security === UserSecurityFilter.TEMP_PASSWORD) {
      query.andWhere('user.mustChangePassword = 1');
    }

    if (telegram === UserTelegramFilter.LINKED) {
      query.andWhere(
        'EXISTS (SELECT 1 FROM user_telegram_links tl WHERE tl.userId = user.id)',
      );
    } else if (telegram === UserTelegramFilter.NOT_LINKED) {
      query.andWhere(
        'NOT EXISTS (SELECT 1 FROM user_telegram_links tl WHERE tl.userId = user.id)',
      );
    }
  }

  /** Ro‘yxat tepasidagi sonlar (foydalanuvchining ko‘rish doirasida). */
  async stats(currentUser: AuthenticatedUser) {
    const query = this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .leftJoin('user.region', 'region')
      .leftJoin('user.district', 'district')
      .leftJoin('user.school', 'school')
      .leftJoin('school.district', 'schoolDistrict');

    this.applyReadScope(query, currentUser);

    const row = await query
      .select('COUNT(*)', 'total')
      .addSelect('COALESCE(SUM(user.isActive = 0), 0)', 'blocked')
      .addSelect(
        'COALESCE(SUM(user.isActive = 1 AND user.mustChangePassword = 1), 0)',
        'tempPassword',
      )
      .addSelect(
        `COALESCE(SUM(user.isActive = 1 AND NOT EXISTS
          (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id)), 0)`,
        'never',
      )
      .addSelect(
        `COALESCE(SUM(user.isActive = 1
          AND EXISTS (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id)
          AND NOT EXISTS (SELECT 1 FROM auth_sessions fs WHERE fs.userId = user.id
                           AND fs.createdAt > DATE_SUB(NOW(3), INTERVAL 30 DAY))), 0)`,
        'inactive30',
      )
      .addSelect(
        `COALESCE(SUM(user.isActive = 1 AND NOT EXISTS
          (SELECT 1 FROM user_telegram_links tl WHERE tl.userId = user.id)), 0)`,
        'noTelegram',
      )
      .getRawOne<Record<string, string>>();

    const num = (key: string) => Number(row?.[key] ?? 0);
    return {
      total: num('total'),
      blocked: num('blocked'),
      tempPassword: num('tempPassword'),
      never: num('never'),
      inactive30: num('inactive30'),
      noTelegram: num('noTelegram'),
    };
  }

  private applyReadScope(
    query: SelectQueryBuilder<User>,
    currentUser: AuthenticatedUser,
  ): void {
    switch (currentUser.role) {
      case UserRole.SUPER_ADMIN:
        return;

      case UserRole.REGION_ADMIN:
        if (!currentUser.regionId) {
          throw new ForbiddenException('Hisobga viloyat biriktirilmagan');
        }

        query.andWhere(
          new Brackets((qb) => {
            qb.where('user.regionId = :scopeRegionId')
              .orWhere('district.regionId = :scopeRegionId')
              .orWhere('schoolDistrict.regionId = :scopeRegionId');
          }),
          { scopeRegionId: currentUser.regionId },
        );
        return;

      case UserRole.DISTRICT_ADMIN:
        if (!currentUser.districtId) {
          throw new ForbiddenException('Hisobga tuman biriktirilmagan');
        }

        query.andWhere(
          new Brackets((qb) => {
            qb.where('user.districtId = :scopeDistrictId').orWhere(
              'school.districtId = :scopeDistrictId',
            );
          }),
          { scopeDistrictId: currentUser.districtId },
        );
        return;

      case UserRole.SCHOOL_ADMIN:
        if (!currentUser.schoolId) {
          throw new ForbiddenException('Hisobga maktab biriktirilmagan');
        }

        query.andWhere('user.schoolId = :scopeSchoolId', {
          scopeSchoolId: currentUser.schoolId,
        });
        return;

      default:
        throw new ForbiddenException(
          'Foydalanuvchilarni ko‘rishga ruxsat yo‘q',
        );
    }
  }

  /** Ro‘yxat/eksport uchun filtrlangan so‘rov (tartib va sahifalashsiz). */
  buildListQuery(filters: GetUsersQueryDto, currentUser: AuthenticatedUser) {
    const {
      search,
      role,
      isActive,
      regionId,
      districtId,
      schoolId,
      security,
      telegram,
    } = filters;

    const query = this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.region', 'region')
      .leftJoinAndSelect('user.district', 'district')
      .leftJoinAndSelect('user.school', 'school')
      .leftJoinAndSelect('district.region', 'districtRegion')
      .leftJoinAndSelect('school.district', 'schoolDistrict')
      .leftJoinAndSelect('schoolDistrict.region', 'schoolRegion');

    this.applyReadScope(query, currentUser);

    if (regionId !== undefined) {
      query.andWhere(
        new Brackets((qb) => {
          qb.where('user.regionId = :filterRegionId')
            .orWhere('district.regionId = :filterRegionId')
            .orWhere('schoolDistrict.regionId = :filterRegionId');
        }),
        { filterRegionId: regionId },
      );
    }

    if (districtId !== undefined) {
      query.andWhere(
        new Brackets((qb) => {
          qb.where('user.districtId = :filterDistrictId').orWhere(
            'school.districtId = :filterDistrictId',
          );
        }),
        { filterDistrictId: districtId },
      );
    }

    if (schoolId !== undefined) {
      query.andWhere('user.schoolId = :filterSchoolId', {
        filterSchoolId: schoolId,
      });
    }

    if (role !== undefined) {
      query.andWhere('user.role = :filterRole', {
        filterRole: role,
      });
    }

    if (isActive !== undefined) {
      query.andWhere('user.isActive = :filterActive', {
        filterActive: isActive,
      });
    }

    this.applyAccountFilters(query, security, telegram);

    if (search) {
      const words = search.split(/\s+/).filter(Boolean);

      words.forEach((word, index) => {
        const escaped = word.replace(/[!%_]/g, '!$&');
        const param = `searchWord${index}`;

        query.andWhere(
          new Brackets((qb) => {
            qb.where(`user.login LIKE :${param} ESCAPE '!'`)
              .orWhere(`user.firstName LIKE :${param} ESCAPE '!'`)
              .orWhere(`user.lastName LIKE :${param} ESCAPE '!'`)
              .orWhere(`user.middleName LIKE :${param} ESCAPE '!'`)
              .orWhere(`user.phoneNumber LIKE :${param} ESCAPE '!'`);
          }),
          { [param]: `%${escaped}%` },
        );
      });
    }

    return query;
  }

  /** Foydalanuvchilarni ro‘yxat ko‘rinishiga keltiradi (oxirgi kirish, Telegram holati bilan). */
  async presentUsers(users: User[]) {
    // Oxirgi kirish: eng so‘nggi sessiya yaratilgan vaqt va kanali (parol / Telegram).
    const lastLogins = new Map<number, { at: Date; channel: string | null }>();
    const telegramLinks = new Map<number, string | null>();
    if (users.length > 0) {
      const ids = users.map((user) => user.id);
      const rows = await this.dataSource.query<
        { userId: number; lastLoginAt: Date; channel: string | null }[]
      >(
        `SELECT s.userId, s.createdAt AS lastLoginAt, s.channel
           FROM auth_sessions s
           JOIN (SELECT userId, MAX(createdAt) AS m FROM auth_sessions
                  WHERE userId IN (?) GROUP BY userId) x
             ON x.userId = s.userId AND x.m = s.createdAt`,
        [ids],
      );
      for (const row of rows)
        lastLogins.set(Number(row.userId), {
          at: new Date(row.lastLoginAt),
          channel: row.channel,
        });
      const links = await this.dataSource.query<
        { userId: number; telegramUsername: string | null }[]
      >(
        'SELECT userId, telegramUsername FROM user_telegram_links WHERE userId IN (?)',
        [ids],
      );
      for (const link of links)
        telegramLinks.set(Number(link.userId), link.telegramUsername);
    }

    return users.map((user) => {
      const resolvedRegion =
        user.region ??
        user.district?.region ??
        user.school?.district?.region ??
        null;

      const resolvedDistrict = user.district ?? user.school?.district ?? null;

      return {
        id: user.id,
        login: user.login,
        fullName: [user.lastName, user.firstName, user.middleName]
          .filter(Boolean)
          .join(' '),
        role: user.role,
        isActive: user.isActive,
        phoneNumber: user.phoneNumber,
        mustChangePassword: user.mustChangePassword,
        lastLoginAt: lastLogins.get(user.id)?.at ?? null,
        // 'telegram' — oxirgi marta mini app orqali kirgan; null — parol bilan.
        lastLoginChannel: lastLogins.get(user.id)?.channel ?? null,
        telegram: {
          linked: telegramLinks.has(user.id),
          username: telegramLinks.get(user.id) ?? null,
        },
        photoUrl: user.photoUrl,
        // Bevosita biriktirilgan vakolat
        scope: {
          regionId: user.regionId,
          districtId: user.districtId,
          schoolId: user.schoolId,
        },

        // Ko‘rsatish uchun hududiy ma’lumotlar
        region: resolvedRegion
          ? {
              id: resolvedRegion.id,
              name: resolvedRegion.name,
            }
          : null,

        district: resolvedDistrict
          ? {
              id: resolvedDistrict.id,
              name: resolvedDistrict.name,
            }
          : null,

        school: user.school
          ? {
              id: user.school.id,
              name: user.school.name,
            }
          : null,

        createdAt: user.createdAt,
      };
    });
  }

  async findAll(filters: GetUsersQueryDto, currentUser: AuthenticatedUser) {
    const { page, limit } = filters;
    const query = this.buildListQuery(filters, currentUser);

    const total = await query.getCount();

    const users = await query
      .orderBy('user.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();

    return {
      data: await this.presentUsers(users),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: number, currentUser: AuthenticatedUser) {
    const query = this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.region', 'region')
      .leftJoinAndSelect('user.district', 'district')
      .leftJoinAndSelect('user.school', 'school')
      .leftJoinAndSelect('district.region', 'districtRegion')
      .leftJoinAndSelect('school.district', 'schoolDistrict')
      .leftJoinAndSelect('schoolDistrict.region', 'schoolRegion')
      .where('user.id = :id', { id });

    this.applyReadScope(query, currentUser);

    const user = await query.getOne();

    if (!user) {
      throw new NotFoundException(
        'Foydalanuvchi topilmadi yoki ko‘rishga ruxsat yo‘q',
      );
    }

    const region =
      user.region ??
      user.district?.region ??
      user.school?.district?.region ??
      null;

    const district = user.district ?? user.school?.district ?? null;

    return {
      id: user.id,
      login: user.login,
      fullName: [user.lastName, user.firstName, user.middleName]
        .filter(Boolean)
        .join(' '),
      role: user.role,
      isActive: user.isActive,
      phoneNumber: user.phoneNumber,
      firstName: user.firstName,
      lastName: user.lastName,
      middleName: user.middleName,
      photoUrl: user.photoUrl,
      scope: {
        regionId: user.regionId,
        districtId: user.districtId,
        schoolId: user.schoolId,
      },

      region: region ? { id: region.id, name: region.name } : null,

      district: district ? { id: district.id, name: district.name } : null,

      school: user.school
        ? { id: user.school.id, name: user.school.name }
        : null,

      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  async update(id: number, dto: UpdateUserDto, currentUser: AuthenticatedUser) {
    if (currentUser.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Foydalanuvchini tahrirlashga ruxsat yo‘q');
    }

    if (
      dto.firstName === undefined &&
      dto.lastName === undefined &&
      dto.middleName === undefined &&
      dto.login === undefined &&
      dto.password === undefined &&
      dto.isActive === undefined &&
      dto.phoneNumber === undefined
    ) {
      throw new BadRequestException(
        'O‘zgartirish uchun kamida bitta maydon yuboring',
      );
    }

    if (isInvalidPhoneInput(dto.phoneNumber)) {
      throw new BadRequestException('Telefon raqami noto‘g‘ri');
    }

    // Parol xeshini tranzaksiyadan oldin hisoblaymiz.
    const passwordHash =
      dto.password !== undefined ? await hashPassword(dto.password) : undefined;

    return this.dataSource.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user) {
        throw new NotFoundException('Foydalanuvchi topilmadi');
      }

      // Bosh administrator hisobini himoyalaymiz.
      if (user.role === UserRole.SUPER_ADMIN && dto.isActive === false) {
        throw new ForbiddenException(
          'Bosh administratorni bloklash mumkin emas',
        );
      }

      // Foydalanuvchi o‘z hisobini bloklay olmaydi.
      if (user.id === currentUser.id && dto.isActive === false) {
        throw new ForbiddenException('O‘z hisobingizni bloklay olmaysiz');
      }

      const loginChanged = dto.login !== undefined && dto.login !== user.login;
      if (dto.login !== undefined && dto.login !== user.login) {
        const existing = await manager.findOneBy(User, {
          login: dto.login,
        });

        if (existing && existing.id !== user.id) {
          throw new ConflictException('Ushbu login band');
        }

        user.login = dto.login;
      }

      if (dto.firstName !== undefined) {
        user.firstName = dto.firstName;
      }

      if (dto.lastName !== undefined) {
        user.lastName = dto.lastName;
      }

      if (dto.middleName !== undefined) {
        user.middleName = dto.middleName;
      }

      if (passwordHash !== undefined) {
        user.passwordHash = passwordHash;
        // Boshqa foydalanuvchiga berilgan parol vaqtinchalik: kirgach almashtiradi.
        if (user.id !== currentUser.id) user.mustChangePassword = true;
      }

      if (dto.isActive !== undefined) {
        user.isActive = dto.isActive;
      }

      if (dto.phoneNumber !== undefined) {
        const phone = normalizeUserPhone(dto.phoneNumber);
        user.phoneNumber = phone?.phoneNumber ?? null;
        user.phoneKey = phone?.phoneKey ?? null;
        // Shaxs kartochkasiga bog‘langan bo‘lsa, raqam u yerda ham yangilanadi (ikki xil raqam bo‘lmasin).
        await manager.query(
          `UPDATE persons p JOIN user_person_links l ON l.personId = p.id
              SET p.phoneNumber = ? WHERE l.userId = ?`,
          [user.phoneNumber, user.id],
        );
      }

      const saved = await manager.save(User, user);

      // Kirish ma'lumotlari o'zgarganda
      // yoki hisob bloklanganda sessiyalarni bekor qilamiz.
      const revokeSessions =
        dto.password !== undefined || loginChanged || dto.isActive === false;

      if (revokeSessions) {
        await manager
          .createQueryBuilder()
          .update(AuthSession)
          .set({ revokedAt: new Date() })
          .where('userId = :userId', { userId: id })
          .andWhere('revokedAt IS NULL')
          .execute();
      }

      return {
        id: saved.id,
        firstName: saved.firstName,
        lastName: saved.lastName,
        middleName: saved.middleName,
        login: saved.login,
        role: saved.role,
        isActive: saved.isActive,
        phoneNumber: saved.phoneNumber,
        regionId: saved.regionId,
        districtId: saved.districtId,
        schoolId: saved.schoolId,
        updatedAt: saved.updatedAt,
      };
    });
  }

  /**
   * Bosh administrator parolni tiklaydi: tasodifiy vaqtinchalik parol yaratiladi va FAQAT shu javobda qaytariladi.
   * Foydalanuvchi eski sessiyalardan chiqariladi va keyingi kirishda parolni almashtirishi shart.
   */
  async resetPassword(id: number, currentUser: AuthenticatedUser) {
    if (currentUser.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Parolni tiklashga ruxsat yo‘q');
    }
    if (id === currentUser.id) {
      throw new ForbiddenException(
        'O‘z parolingizni «Profil» bo‘limida almashtiring',
      );
    }
    const password = generatePassword();
    const passwordHash = await hashPassword(password);

    await this.dataSource.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException('Foydalanuvchi topilmadi');
      if (user.role === UserRole.SUPER_ADMIN)
        throw new ForbiddenException(
          'Boshqa bosh administrator parolini tiklab bo‘lmaydi',
        );
      user.passwordHash = passwordHash;
      user.mustChangePassword = true;
      await manager.save(User, user);
      await manager
        .createQueryBuilder()
        .update(AuthSession)
        .set({ revokedAt: new Date() })
        .where('userId = :userId', { userId: id })
        .andWhere('revokedAt IS NULL')
        .execute();
    });
    return { password };
  }

  async remove(id: number, currentUser: AuthenticatedUser) {
    if (currentUser.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Foydalanuvchini bloklashga ruxsat yo‘q');
    }

    if (id === currentUser.id) {
      throw new ForbiddenException('O‘z hisobingizni bloklay olmaysiz');
    }

    const result = await this.update(id, { isActive: false }, currentUser);

    return {
      message: 'Foydalanuvchi bloklandi',
      id: result.id,
      login: result.login,
      isActive: result.isActive,
    };
  }
}
