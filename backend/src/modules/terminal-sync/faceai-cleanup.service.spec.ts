jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));

import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';

import { FaceAiService } from '../terminals/faceai.service';
import { startFakeCamera } from '../terminals/testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
  FakePerson,
} from '../terminals/testing/faceai-fake-camera.testkit';
import { FaceAiCleanupService } from './faceai-cleanup.service';

/** TypeORM so‘rov quruvchisini taqlid qiladi: zanjir davom etadi, natija oxirida. */
function queryBuilder(result: { rawMany?: unknown[]; one?: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  for (const name of ['innerJoin', 'select', 'where', 'andWhere']) {
    chain[name] = jest.fn(() => chain);
  }
  chain.getRawMany = jest.fn(() => Promise.resolve(result.rawMany ?? []));
  chain.getOne = jest.fn(() => Promise.resolve(result.one ?? null));
  return chain;
}

const KEPT = Array.from({ length: 100 }, (_, i) => `${10_000_000_000_000 + i}`);
const STALE = Array.from({ length: 20 }, (_, i) => `${20_000_000_000_000 + i}`);
const LEGACY = Array.from({ length: 5 }, (_, i) => `${30_000_000_000_000 + i}`);
const NOT_ON_CAMERA = Array.from(
  { length: 10 },
  (_, i) => `${40_000_000_000_000 + i}`,
);
const UNKNOWN = ['1', '21', 'guard-1', 'TEST', 'abc'];

function cameraPeople(): FakePerson[] {
  return [
    ...KEPT.map((pnfl) => ({ faceId: `P${pnfl}`, username: `Kept ${pnfl}` })),
    ...STALE.map((pnfl) => ({ faceId: `P${pnfl}`, username: `Stale ${pnfl}` })),
    // Eski yuklash: harfsiz 14 raqamli ID.
    ...LEGACY.map((pnfl) => ({ faceId: pnfl, username: `Legacy ${pnfl}` })),
    ...UNKNOWN.map((faceId) => ({ faceId, username: `Other ${faceId}` })),
  ];
}

describe('FaceAiCleanupService', () => {
  let camera: FakeCamera;

  async function setup(
    options: {
      cameraOptions?: FakeCameraOptions;
      activeBatch?: boolean;
      lockBusy?: boolean;
      emptySchool?: boolean;
    } = {},
  ) {
    camera = await startFakeCamera(cameraPeople(), options.cameraOptions);
    const lockRun = jest.fn(
      async (
        _terminalId: number,
        operation: (assertOwned: () => Promise<void>) => Promise<unknown>,
      ) =>
        options.lockBusy
          ? { acquired: false }
          : {
              acquired: true,
              result: await operation(() => Promise.resolve()),
            },
    );
    const service = new FaceAiCleanupService(
      {
        createQueryBuilder: jest.fn(() =>
          queryBuilder({
            rawMany: options.emptySchool
              ? []
              : [...KEPT, ...NOT_ON_CAMERA].map((pnfl) => ({ pnfl })),
          }),
        ),
      } as never,
      {
        createQueryBuilder: jest.fn(() =>
          queryBuilder({ one: options.activeBatch ? { id: '42' } : null }),
        ),
      } as never,
      {
        faceAiTerminal: jest.fn(() => Promise.resolve(camera.terminal)),
      } as never,
      new FaceAiService(),
      { run: lockRun } as never,
    );
    return { service, lockRun };
  }

  const deletes = () =>
    camera.calls.filter((call) => call.path.startsWith('/person/delete'));

  afterEach(() => camera.close());

  it('scan: kamerani maktab ro‘yxati bilan solishtiradi', async () => {
    const { service } = await setup();
    const scan = await service.scan(7);

    expect(scan).toMatchObject({
      terminalId: 7,
      cameraTotal: 130,
      listed: 130,
      complete: true,
      schoolPersons: 110,
      matched: 100,
      stale: 25,
      unknown: 5,
    });
    expect(scan.staleSample).toHaveLength(20);
    expect(scan.staleSample[0]).toEqual({
      faceId: 'P20000000000000',
      pnfl: '20000000000000',
      name: 'Stale 20000000000000',
    });
    expect(scan.unknownSample.map((s) => s.faceId)).toEqual(UNKNOWN);
    expect(scan.unknownSample[0].pnfl).toBeNull();
    // Faqat o‘qish: hech narsa o‘chirilmagan.
    expect(deletes()).toHaveLength(0);
    expect(camera.persons.size).toBe(130);
  });

  it('scan: siljish (offset) proshivkasida ham bir xil natija', async () => {
    const { service } = await setup({ cameraOptions: { offsetMode: true } });
    const scan = await service.scan(7);
    expect(scan).toMatchObject({
      listed: 130,
      matched: 100,
      stale: 25,
      unknown: 5,
    });
  });

  it('STALE: faqat ro‘yxatda yo‘q (tizim yuklagan) yozuvlarni o‘chiradi', async () => {
    const { service } = await setup();
    const result = await service.deletePersons(
      7,
      { scope: 'STALE', expectedCount: 25 },
      1,
    );

    expect(result).toMatchObject({
      scope: 'STALE',
      requested: 25,
      deleted: 25,
      failed: 0,
      before: 130,
      after: 105,
      removed: 25,
    });
    const left = [...camera.persons.keys()];
    // Maktab ro‘yxatidagilar to‘liq saqlangan.
    for (const pnfl of KEPT) expect(left).toContain(`P${pnfl}`);
    // Tizim formatiga mos kelmaganlarga tegilmagan.
    for (const id of UNKNOWN) expect(left).toContain(id);
    for (const pnfl of STALE) expect(left).not.toContain(`P${pnfl}`);
    for (const pnfl of LEGACY) expect(left).not.toContain(pnfl);
  });

  it('UNKNOWN: faqat tizim formatida bo‘lmagan yozuvlarni o‘chiradi', async () => {
    const { service } = await setup();
    const result = await service.deletePersons(7, {
      scope: 'UNKNOWN',
      expectedCount: 5,
    });

    expect(result).toMatchObject({
      deleted: 5,
      before: 130,
      after: 125,
      removed: 5,
    });
    expect([...camera.persons.keys()]).not.toContain('guard-1');
    expect(camera.persons.size).toBe(125);
  });

  it('ko‘rsatilgan son kameradagi holatga mos kelmasa — hech narsa o‘chirilmaydi', async () => {
    const { service } = await setup();

    const error = await service
      .deletePersons(7, { scope: 'STALE', expectedCount: 24 })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'PREVIEW_STALE',
      expected: 24,
      actual: 25,
    });
    expect(deletes()).toHaveLength(0);
    expect(camera.persons.size).toBe(130);
  });

  it('ALL: son mos kelsa hammasini o‘chiradi, kelmasa — rad etadi', async () => {
    const { service } = await setup();

    await expect(
      service.deletePersons(7, { scope: 'ALL', expectedCount: 129 }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(deletes()).toHaveLength(0);

    const result = await service.deletePersons(7, {
      scope: 'ALL',
      expectedCount: 130,
    });
    expect(result).toMatchObject({
      scope: 'ALL',
      requested: 130,
      before: 130,
      after: 0,
      removed: 130,
    });
    expect(camera.persons.size).toBe(0);
    expect(deletes().map((c) => c.path)).toEqual(['/person/delete/all']);
  });

  it('ONE: bitta PNFL ni P+PNFL ko‘rinishida o‘chiradi', async () => {
    const { service } = await setup();
    const result = await service.deletePersons(7, {
      scope: 'ONE',
      pnfl: STALE[0],
    });

    expect(result).toMatchObject({
      requested: 1,
      deleted: 1,
      before: 130,
      after: 129,
      removed: 1,
    });
    expect(camera.persons.has(`P${STALE[0]}`)).toBe(false);
    expect(camera.persons.size).toBe(129);
  });

  it('ONE: kamerada bo‘lmagan PNFL — removed 0 (haqiqiy o‘zgarish ko‘rsatiladi)', async () => {
    const { service } = await setup();
    const result = await service.deletePersons(7, {
      scope: 'ONE',
      pnfl: '99999999999999',
    });
    expect(result.removed).toBe(0);
  });

  it('PNFL noto‘g‘ri yoki son berilmagan bo‘lsa — 400', async () => {
    const { service } = await setup();
    await expect(
      service.deletePersons(7, { scope: 'ONE', pnfl: '123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.deletePersons(7, { scope: 'STALE' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(deletes()).toHaveLength(0);
  });

  it('yuklash topshirig‘i ketayotgan bo‘lsa — rad etadi', async () => {
    const { service, lockRun } = await setup({ activeBatch: true });
    const error = await service
      .deletePersons(7, { scope: 'ALL', expectedCount: 130 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SYNC_IN_PROGRESS',
    });
    expect(lockRun).not.toHaveBeenCalled();
    expect(camera.persons.size).toBe(130);
  });

  it('terminal band (qulf olinmadi) bo‘lsa — rad etadi', async () => {
    const { service } = await setup({ lockBusy: true });
    const error = await service
      .deletePersons(7, { scope: 'STALE', expectedCount: 25 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'TERMINAL_BUSY',
    });
    expect(deletes()).toHaveLength(0);
  });

  it('maktab ro‘yxati bo‘sh bo‘lsa STALE hech narsani o‘chirmaydi', async () => {
    const { service } = await setup({ emptySchool: true });
    const error = await service
      .deletePersons(7, { scope: 'STALE', expectedCount: 130 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SCHOOL_LIST_EMPTY',
    });
    expect(deletes()).toHaveLength(0);
    expect(camera.persons.size).toBe(130);
  });

  it('kamera delete/part ni rad etsa ham STALE to‘liq bajariladi', async () => {
    const { service } = await setup({
      cameraOptions: { rejectPartDelete: true },
    });
    const result = await service.deletePersons(7, {
      scope: 'STALE',
      expectedCount: 25,
    });
    expect(result).toMatchObject({ deleted: 25, failed: 0, removed: 25 });
    expect(camera.persons.size).toBe(105);
  });

  it('kameraga ulanib bo‘lmasa — 502 (BadGateway), xabar saqlanadi', async () => {
    const { service } = await setup();
    await camera.close();

    const error = await service.scan(7).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toContain('Kameraga ulanib bo‘lmadi');

    await expect(
      service.deletePersons(7, { scope: 'STALE', expectedCount: 25 }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });
});
