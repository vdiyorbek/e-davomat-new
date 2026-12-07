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

import { ParentApiService } from './parent-api.service';
import type { ParentLink } from './telegram-init-data.guard';

const link = { id: 7, phoneKey: '931234567' } as ParentLink;

function make() {
  const query = jest.fn().mockResolvedValue([]);
  const parents = {
    childrenOf: jest.fn().mockResolvedValue([{ personId: 10, schoolId: 3 }]),
  };
  const service = new ParentApiService(
    { query } as never,
    parents as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, query };
}

describe('Farzandni ro‘yxatdan chiqarish', () => {
  it('o‘z farzandini chiqaradi (maktab yozuvi o‘zgarmaydi)', async () => {
    const { service, query } = make();
    await expect(service.removeChild(link, 10)).resolves.toEqual({
      removed: true,
    });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT IGNORE INTO parent_hidden_children');
    expect(params).toEqual(['931234567', 10]);
  });

  it('o‘zganing farzandini chiqarib bo‘lmaydi', async () => {
    const { service, query } = make();
    await expect(service.removeChild(link, 999)).rejects.toThrow(
      'biriktirilmagan',
    );
    expect(query).not.toHaveBeenCalled();
  });
});
