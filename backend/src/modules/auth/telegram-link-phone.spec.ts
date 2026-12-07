import 'reflect-metadata';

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

import { UserRole } from '../users/enums/user-role.enum';
import { isInvalidPhoneInput, normalizeUserPhone } from '../users/user-phone';
import { TelegramLinkService } from './telegram-link.service';

describe('Foydalanuvchi telefon raqami', () => {
  it('raqamni bir xil ko‘rinishga keltiradi', () => {
    expect(normalizeUserPhone('90 123-45-67')).toEqual({
      phoneNumber: '+998901234567',
      phoneKey: '901234567',
    });
    expect(normalizeUserPhone('+998 (90) 123 45 67')?.phoneKey).toBe(
      '901234567',
    );
    expect(normalizeUserPhone('8 90 123 45 67')?.phoneKey).toBe('901234567');
  });

  it('bo‘sh yoki yaroqsiz raqam null; bo‘sh matn xato hisoblanmaydi', () => {
    expect(normalizeUserPhone('')).toBeNull();
    expect(normalizeUserPhone('123')).toBeNull();
    expect(isInvalidPhoneInput('')).toBe(false);
    expect(isInvalidPhoneInput('   ')).toBe(false);
    expect(isInvalidPhoneInput('123')).toBe(true);
    expect(isInvalidPhoneInput(undefined)).toBe(false);
  });
});

describe('Telegram: telefon raqami bo‘yicha xodimni ulash', () => {
  type Row = {
    id: number;
    firstName: string;
    lastName: string;
    login: string;
    role: UserRole;
    tgId: number | null;
  };
  let rows: Row[];
  let existingLink: { userId: number } | undefined;
  let inserts: unknown[][];
  let service: TelegramLinkService;
  const tg = { id: 500, username: 'ali', language: 'uz' };

  const user = (over: Partial<Row> = {}): Row => ({
    id: 1,
    firstName: 'Ali',
    lastName: 'Valiyev',
    login: 'ali',
    role: UserRole.TEACHER,
    tgId: null,
    ...over,
  });

  beforeEach(() => {
    rows = [];
    existingLink = undefined;
    inserts = [];
    const dataSource = {
      query: jest.fn((sql: string, params: unknown[]) => {
        if (sql.includes('FROM users u')) return Promise.resolve(rows);
        if (sql.includes('FROM user_telegram_links WHERE telegramUserId'))
          return Promise.resolve(existingLink ? [existingLink] : []);
        if (sql.includes('INSERT INTO user_telegram_links'))
          inserts.push(params);
        return Promise.resolve([]);
      }),
    };
    service = new TelegramLinkService(
      dataSource as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('raqam topilmasa — none', async () => {
    expect(await service.linkByPhone(tg, '901234567')).toEqual({
      status: 'none',
    });
    expect(inserts).toHaveLength(0);
  });

  it('bitta mos o‘qituvchi parolsiz ulanadi', async () => {
    rows = [user()];
    expect(await service.linkByPhone(tg, '901234567')).toEqual({
      status: 'linked',
      name: 'Valiyev Ali',
      role: UserRole.TEACHER,
    });
    expect(inserts).toHaveLength(1);
  });

  it('admin rollari parolsiz ulanmaydi', async () => {
    for (const role of [
      UserRole.SUPER_ADMIN,
      UserRole.REGION_ADMIN,
      UserRole.DISTRICT_ADMIN,
      UserRole.SCHOOL_ADMIN,
    ]) {
      rows = [user({ role })];
      expect(await service.linkByPhone(tg, '901234567')).toEqual({
        status: 'needLogin',
      });
    }
    expect(inserts).toHaveLength(0);
  });

  it('bir nechta mos hisob bo‘lsa — hisob tanlanmaydi, login va parol so‘raladi', async () => {
    rows = [user(), user({ id: 2, login: 'vali' })];
    expect(await service.linkByPhone(tg, '901234567')).toEqual({
      status: 'needLogin',
    });
    expect(inserts).toHaveLength(0);
  });

  it('hisob boshqa Telegramga ulangan bo‘lsa — parolsiz almashtirilmaydi', async () => {
    rows = [user({ tgId: 999 })];
    expect(await service.linkByPhone(tg, '901234567')).toEqual({
      status: 'needLogin',
    });
    expect(inserts).toHaveLength(0);
  });

  it('shu Telegram boshqa hisobga ulangan bo‘lsa — parolsiz ulanmaydi', async () => {
    rows = [user()];
    existingLink = { userId: 77 };
    expect(await service.linkByPhone(tg, '901234567')).toEqual({
      status: 'needLogin',
    });
    expect(inserts).toHaveLength(0);
  });

  it('shu Telegram allaqachon shu hisobga ulangan bo‘lsa — qayta ulanadi', async () => {
    rows = [user({ tgId: 500 })];
    existingLink = { userId: 1 };
    expect((await service.linkByPhone(tg, '901234567')).status).toBe('linked');
  });
});
