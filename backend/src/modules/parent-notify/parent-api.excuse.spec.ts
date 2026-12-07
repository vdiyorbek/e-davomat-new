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
const pdf = {
  buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
  originalname: 'spravka.pdf',
};

function make(pendingCount = 0) {
  const create = jest.fn().mockResolvedValue({
    id: 55,
    status: 'PENDING',
    startDate: '2099-01-01',
    endDate: '2099-01-02',
  });
  const dataSource = {
    query: jest.fn().mockResolvedValue([{ total: pendingCount }]),
  };
  const parents = {
    childrenOf: jest.fn().mockResolvedValue([
      {
        personId: 10,
        schoolId: 3,
        showEventPhotos: false,
      },
    ]),
  };
  const service = new ParentApiService(
    dataSource as never,
    parents as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, create };
}

const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tashkent',
}).format(new Date());

describe('ParentApiService.submitExcuse', () => {
  it('PENDING ariza yaratadi va ota-ona ulanishini yozadi', async () => {
    const { service, create } = make();
    const result = await service.submitExcuse(
      link,
      10,
      {
        reason: 'ILLNESS',
        startDate: today,
        endDate: today,
        note: ' shamollash ',
      },
      pdf,
    );
    expect(result.id).toBe(55);
    const [dto, , , options] = create.mock.calls[0] as unknown[][];
    expect(dto).toMatchObject({
      personId: 10,
      schoolId: 3,
      reason: 'ILLNESS',
      reasonNote: 'shamollash',
    });
    expect(options).toEqual({ pending: true, submittedByLinkId: 7 });
  });

  it('o‘zganing farzandi uchun rad etadi', async () => {
    const { service } = make();
    await expect(
      service.submitExcuse(
        link,
        999,
        { reason: 'ILLNESS', startDate: today, endDate: today },
        pdf,
      ),
    ).rejects.toThrow('biriktirilmagan');
  });

  it('hujjatsiz, noto‘g‘ri sabab va eski sanalarni rad etadi', async () => {
    const { service } = make();
    const body = { reason: 'ILLNESS', startDate: today, endDate: today };
    await expect(
      service.submitExcuse(link, 10, body, undefined),
    ).rejects.toThrow('hujjat');
    await expect(
      service.submitExcuse(link, 10, { ...body, reason: 'OLYMPIAD' }, pdf),
    ).rejects.toThrow('Sabab');
    await expect(
      service.submitExcuse(
        link,
        10,
        { ...body, startDate: '2020-01-01', endDate: '2020-01-02' },
        pdf,
      ),
    ).rejects.toThrow('14 kun');
  });

  it('ko‘rib chiqilayotgan arizalar 5 tadan oshsa rad etadi', async () => {
    const { service, create } = make(5);
    await expect(
      service.submitExcuse(
        link,
        10,
        { reason: 'FAMILY', startDate: today, endDate: today },
        pdf,
      ),
    ).rejects.toThrow('ko‘p');
    expect(create).not.toHaveBeenCalled();
  });
});
