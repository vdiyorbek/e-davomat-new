/**
 * Ma’lumot doirasi (hudud/maktab) va egalik tekshiruvlari. Bu testlar bazasiz ishlaydi:
 * so‘rov quruvchi o‘rniga yozib oluvchi soxta obyekt ishlatiladi.
 */
import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthenticatedUser } from '../../modules/auth/interfaces/authenticated-request.interface';
import { UserRole } from '../../modules/users/enums/user-role.enum';

jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: {} }));
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  Interval: () => () => undefined,
  Timeout: () => () => undefined,
  CronExpression: {},
  ScheduleModule: {},
}));
jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  InjectQueue: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  BullModule: {},
}));

import { assertSchoolAccess } from '../../modules/classes/school-access';
import { UsersService } from '../../modules/users/users.service';
import { UsersBulkService } from '../../modules/users/users-bulk.service';
import { DailyAttendanceReadService } from '../../modules/daily-attendance/daily-attendance-read.service';
import { ExportJobsService } from '../../modules/export-jobs/export-jobs.service';
import { SessionsService } from '../../modules/auth/sessions.service';
import { TelegramLinkService } from '../../modules/auth/telegram-link.service';

const user = (
  role: UserRole,
  scope: Partial<AuthenticatedUser> = {},
): AuthenticatedUser => ({
  id: 10,
  login: 'u',
  firstName: null,
  lastName: null,
  middleName: null,
  role,
  regionId: null,
  districtId: null,
  schoolId: null,
  photoUrl: null,
  ...scope,
});

const superAdmin = user(UserRole.SUPER_ADMIN, { id: 1 });
const regionAdmin = user(UserRole.REGION_ADMIN, { id: 2, regionId: 5 });
const districtAdmin = user(UserRole.DISTRICT_ADMIN, { id: 3, districtId: 50 });
const schoolAdmin = user(UserRole.SCHOOL_ADMIN, { id: 4, schoolId: 500 });

/** `andWhere` chaqiruvlarini va parametrlarini yozib oluvchi soxta so‘rov quruvchi. */
function fakeQuery() {
  const calls: { where: unknown; params: Record<string, unknown> }[] = [];
  const query: Record<string, unknown> = {};
  const chain = () => query;
  for (const name of [
    'leftJoin',
    'leftJoinAndSelect',
    'innerJoin',
    'innerJoinAndSelect',
    'select',
    'addSelect',
    'orderBy',
  ])
    query[name] = chain;
  query.where = (where: unknown, params: Record<string, unknown> = {}) => {
    calls.push({ where, params });
    return query;
  };
  query.andWhere = query.where;
  return { query, calls };
}

const paramsOf = (calls: { params: Record<string, unknown> }[]) =>
  Object.assign({}, ...calls.map((call) => call.params)) as Record<
    string,
    unknown
  >;
const textOf = (calls: { where: unknown }[]) =>
  calls
    .map((call) => (typeof call.where === 'string' ? call.where : '[Brackets]'))
    .join(' | ');

describe('Maktab boshqaruv huquqi (assertSchoolAccess)', () => {
  const school = { id: 500, districtId: 50, district: { regionId: 5 } };
  const other = { id: 999, districtId: 99, district: { regionId: 9 } };

  it('bosh admin hamma maktabga ruxsat', () => {
    expect(() => assertSchoolAccess(superAdmin, other)).not.toThrow();
  });

  it('viloyat admin faqat o‘z viloyatiga', () => {
    expect(() => assertSchoolAccess(regionAdmin, school)).not.toThrow();
    expect(() => assertSchoolAccess(regionAdmin, other)).toThrow(
      ForbiddenException,
    );
  });

  it('tuman admin faqat o‘z tumaniga', () => {
    expect(() => assertSchoolAccess(districtAdmin, school)).not.toThrow();
    expect(() => assertSchoolAccess(districtAdmin, other)).toThrow(
      ForbiddenException,
    );
  });

  it('maktab admin faqat o‘z maktabiga', () => {
    expect(() => assertSchoolAccess(schoolAdmin, school)).not.toThrow();
    expect(() => assertSchoolAccess(schoolAdmin, other)).toThrow(
      ForbiddenException,
    );
  });

  it('hududi biriktirilmagan admin va boshqa rollar rad etiladi', () => {
    expect(() =>
      assertSchoolAccess(user(UserRole.SCHOOL_ADMIN), school),
    ).toThrow(ForbiddenException);
    for (const role of [
      UserRole.TEACHER,
      UserRole.STUDENT,
      UserRole.USER,
      UserRole.MAHALLA_INSPECTOR,
    ])
      expect(() => assertSchoolAccess(user(role), school)).toThrow(
        ForbiddenException,
      );
  });
});

describe('Foydalanuvchilar ro‘yxati doirasi (UsersService)', () => {
  function run(actor: AuthenticatedUser) {
    const { query, calls } = fakeQuery();
    const service = new UsersService({
      getRepository: () => ({ createQueryBuilder: () => query }),
    } as never);
    (
      service as unknown as {
        applyReadScope: (q: unknown, u: AuthenticatedUser) => void;
      }
    ).applyReadScope(query, actor);
    return calls;
  }

  it('bosh admin: cheklov yo‘q', () => {
    expect(run(superAdmin)).toHaveLength(0);
  });

  it('viloyat admin: faqat o‘z viloyati', () => {
    expect(paramsOf(run(regionAdmin))).toEqual({ scopeRegionId: 5 });
  });

  it('tuman admin: faqat o‘z tumani', () => {
    expect(paramsOf(run(districtAdmin))).toEqual({ scopeDistrictId: 50 });
  });

  it('maktab admin: faqat o‘z maktabi', () => {
    const calls = run(schoolAdmin);
    expect(paramsOf(calls)).toEqual({ scopeSchoolId: 500 });
    expect(textOf(calls)).toContain('user.schoolId = :scopeSchoolId');
  });

  it('hududi biriktirilmagan admin va quyi rollar ro‘yxatni ko‘ra olmaydi', () => {
    for (const actor of [
      user(UserRole.REGION_ADMIN),
      user(UserRole.DISTRICT_ADMIN),
      user(UserRole.SCHOOL_ADMIN),
      user(UserRole.TEACHER),
      user(UserRole.STUDENT),
      user(UserRole.USER),
      user(UserRole.MAHALLA_INSPECTOR),
    ])
      expect(() => run(actor)).toThrow(ForbiddenException);
  });
});

describe('Davomat ro‘yxati doirasi (DailyAttendanceReadService)', () => {
  function run(actor: AuthenticatedUser) {
    const { query, calls } = fakeQuery();
    const service = new DailyAttendanceReadService(
      { getRepository: () => ({ createQueryBuilder: () => query }) } as never,
      {} as never,
      {} as never,
    );
    (
      service as unknown as { scopedQuery: (u: AuthenticatedUser) => unknown }
    ).scopedQuery(actor);
    return calls;
  }

  it('har bir admin faqat o‘z doirasidagi davomatni ko‘radi', () => {
    expect(run(superAdmin)).toHaveLength(0);
    expect(paramsOf(run(regionAdmin))).toEqual({ scopeRegionId: 5 });
    expect(paramsOf(run(districtAdmin))).toEqual({ scopeDistrictId: 50 });
    expect(paramsOf(run(schoolAdmin))).toEqual({ scopeSchoolId: 500 });
  });

  it('hududsiz admin va boshqa rollar davomatni ko‘ra olmaydi', () => {
    for (const actor of [
      user(UserRole.REGION_ADMIN),
      user(UserRole.DISTRICT_ADMIN),
      user(UserRole.SCHOOL_ADMIN),
      user(UserRole.TEACHER),
      user(UserRole.STUDENT),
      user(UserRole.USER),
      user(UserRole.MAHALLA_INSPECTOR),
    ])
      expect(() => run(actor)).toThrow(ForbiddenException);
  });
});

describe('Eksport topshiriqlari egaligi (ExportJobsService)', () => {
  const job = { id: 7, userId: 2, status: 'DONE', filePath: null };

  function service(rows: unknown[]) {
    return new ExportJobsService(
      { query: jest.fn().mockResolvedValue(rows) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('boshqa foydalanuvchining eksportini ko‘rish va o‘chirish mumkin emas', async () => {
    await expect(service([job]).open(7, schoolAdmin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service([job]).remove(7, schoolAdmin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('egasi ruxsat tekshiruvidan o‘tadi (fayl tayyor bo‘lmasa — topilmadi)', async () => {
    await expect(service([job]).open(7, regionAdmin)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('mavjud bo‘lmagan eksport — topilmadi', async () => {
    await expect(service([]).open(7, superAdmin)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('Sessiyalar faqat shu foydalanuvchiniki (SessionsService)', () => {
  it('ro‘yxat va tugatish so‘rovlari foydalanuvchi ID siga bog‘langan', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue({ affectedRows: 0 });
    const service = new SessionsService({ query } as never);

    const calls = query.mock.calls as [string, unknown[]][];
    await service.list(42, 'current');
    expect(calls[0][0]).toContain('WHERE userId = ?');
    expect(calls[0][1]).toEqual([42]);

    await expect(service.revoke(42, 'sid')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(calls[1][0]).toContain('userId = ?');
    expect(calls[1][1]).toEqual(['sid', 42]);

    await service.revokeAll(42, 'keep');
    expect(calls[2][0]).toContain('id <> ?');
    expect(calls[2][1]).toEqual([42, 'keep']);
  });
});

describe('Ommaviy amallar (UsersBulkService)', () => {
  const bulk = new UsersBulkService({} as never, {} as never);

  it('bosh admindan boshqa hech kim ommaviy amal bajara olmaydi', async () => {
    for (const actor of [
      regionAdmin,
      districtAdmin,
      schoolAdmin,
      user(UserRole.TEACHER),
      user(UserRole.USER),
    ])
      await expect(bulk.bulk('block', [1], actor)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
  });

  it('bo‘sh yoki 200 tadan ko‘p ro‘yxat rad etiladi', async () => {
    await expect(bulk.bulk('block', [], superAdmin)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      bulk.bulk(
        'block',
        Array.from({ length: 201 }, (_, i) => i + 1),
        superAdmin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Telegram orqali kirish rollari (TelegramLinkService)', () => {
  const TOKEN = '123456:TESTTOKENTESTTOKENTESTTOKENTEST';
  let service: TelegramLinkService;
  let setting: boolean;
  let current: { role: UserRole; isActive: boolean };

  // To‘g‘ri imzolangan initData (token bilan).
  function initData(): string {
    const data: Record<string, string> = {
      auth_date: String(Math.floor(Date.now() / 1000)),
      query_id: 'AAH',
      user: JSON.stringify({ id: 777, first_name: 'T' }),
    };
    const check = Object.keys(data)
      .sort()
      .map((key) => `${key}=${data[key]}`)
      .join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
    const hash = createHmac('sha256', secret).update(check).digest('hex');
    return new URLSearchParams({ ...data, hash }).toString();
  }

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    setting = false;
    current = { role: UserRole.TEACHER, isActive: true };
    service = new TelegramLinkService(
      {
        query: jest.fn().mockResolvedValue([{ userId: 10 }]),
        getRepository: () => ({
          findOne: () =>
            Promise.resolve(current.isActive ? { id: 10, ...current } : null),
        }),
      } as never,
      { loginAsUser: jest.fn().mockResolvedValue({ body: {} }) } as never,
      { configured: true } as never,
      { getBool: () => setting } as never,
    );
  });

  it('bosh admin: sozlama o‘chiq bo‘lsa rad etiladi, yoqilsa kiradi', async () => {
    current.role = UserRole.SUPER_ADMIN;
    await expect(service.loginWithInitData(initData())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    setting = true;
    await expect(service.loginWithInitData(initData())).resolves.toBeDefined();
  });

  it('boshqa barcha rollar (viloyat admin, sinf rahbari, o‘quvchi...) sozlamasiz kira oladi', async () => {
    for (const role of [
      UserRole.REGION_ADMIN,
      UserRole.DISTRICT_ADMIN,
      UserRole.SCHOOL_ADMIN,
      UserRole.MAHALLA_INSPECTOR,
      UserRole.TEACHER,
      UserRole.STUDENT,
      UserRole.USER,
    ]) {
      current.role = role;
      await expect(
        service.loginWithInitData(initData()),
      ).resolves.toBeDefined();
    }
  });

  it('bloklangan hisob va noto‘g‘ri imzo rad etiladi', async () => {
    current.isActive = false;
    await expect(service.loginWithInitData(initData())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    current.isActive = true;
    await expect(
      service.loginWithInitData('auth_date=1&hash=' + '0'.repeat(64)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('Mini appda login-parol bilan ulash (TelegramLinkService.linkWithCredentials)', () => {
  const TOKEN = '123456:TESTTOKENTESTTOKENTESTTOKENTEST';
  let queries: string[];
  let verify: jest.Mock;
  let loginAsUser: jest.Mock;
  let setting: boolean;
  let existing: { userId: number }[];
  let service: TelegramLinkService;

  function initData(id = 777): string {
    const data: Record<string, string> = {
      auth_date: String(Math.floor(Date.now() / 1000)),
      query_id: 'AAH',
      user: JSON.stringify({ id, first_name: 'T', language_code: 'ru' }),
    };
    const check = Object.keys(data)
      .sort()
      .map((key) => `${key}=${data[key]}`)
      .join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
    const hash = createHmac('sha256', secret).update(check).digest('hex');
    return new URLSearchParams({ ...data, hash }).toString();
  }

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
    queries = [];
    setting = false;
    existing = [];
    verify = jest.fn().mockResolvedValue({
      id: 10,
      role: UserRole.TEACHER,
      login: 'u',
      firstName: 'A',
      lastName: 'B',
    });
    loginAsUser = jest.fn().mockResolvedValue({ body: {} });
    service = new TelegramLinkService(
      {
        query: jest.fn((sql: string) => {
          queries.push(sql);
          return Promise.resolve(
            sql.startsWith('SELECT userId FROM user_telegram_links')
              ? existing
              : [],
          );
        }),
      } as never,
      { verifyCredentials: verify, loginAsUser } as never,
      {
        configured: true,
        sendMessage: jest.fn().mockResolvedValue(undefined),
        call: jest.fn().mockResolvedValue({}),
      } as never,
      { getBool: () => setting } as never,
    );
  });

  it('to‘g‘ri imzo va parol bilan ulaydi va sessiya beradi', async () => {
    await service.linkWithCredentials(initData(), ' U ', 'parol');
    expect(verify).toHaveBeenCalledWith('u', 'parol');
    expect(
      queries.some((sql) => sql.includes('INSERT INTO user_telegram_links')),
    ).toBe(true);
    expect(loginAsUser).toHaveBeenCalled();
  });

  it('noto‘g‘ri imzo bilan login-parol tekshirilmaydi ham', async () => {
    await expect(
      service.linkWithCredentials(
        'auth_date=1&hash=' + '0'.repeat(64),
        'u',
        'p',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verify).not.toHaveBeenCalled();
  });

  it('noto‘g‘ri parol 401 beradi va 5 urinishdan keyin bloklanadi', async () => {
    verify.mockRejectedValue(new UnauthorizedException('x'));
    for (let i = 0; i < 5; i++)
      await expect(
        service.linkWithCredentials(initData(), 'u', 'bad'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.linkWithCredentials(initData(), 'u', 'bad'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(verify).toHaveBeenCalledTimes(5);
  });

  it('bosh admin uchun sozlama o‘chiq bo‘lsa ulanmaydi', async () => {
    verify.mockResolvedValue({ id: 1, role: UserRole.SUPER_ADMIN, login: 'a' });
    await expect(
      service.linkWithCredentials(initData(), 'a', 'p'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queries.some((sql) => sql.includes('INSERT INTO'))).toBe(false);
    setting = true;
    await expect(
      service.linkWithCredentials(initData(), 'a', 'p'),
    ).resolves.toBeDefined();
  });

  it('Telegram hisobi boshqa foydalanuvchiga ulangan bo‘lsa — ziddiyat', async () => {
    existing = [{ userId: 99 }];
    await expect(
      service.linkWithCredentials(initData(), 'u', 'p'),
    ).rejects.toThrow('boshqa foydalanuvchiga');
    expect(loginAsUser).not.toHaveBeenCalled();
  });
});
