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

const link = {
  id: 7,
  telegramUserId: 555,
  phoneKey: '931234567',
} as ParentLink;
const photo = { buffer: Buffer.from('jpeg') };

function make(enabled = true) {
  const store = new Map<string, string>();
  const redis = {
    getClient: () => ({
      set: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve('OK');
      }),
      get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
      del: jest.fn((key: string) => {
        store.delete(key);
        return Promise.resolve(1);
      }),
    }),
  };
  const face = {
    enabled,
    match: jest.fn(),
    recordPick: jest.fn().mockResolvedValue(undefined),
    attachChild: jest.fn().mockResolvedValue('OK'),
  };
  const service = new ParentApiService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    face as never,
    redis as never,
    {} as never,
  );
  return { service, face, store };
}

describe('Mini App: farzandni rasm orqali qo‘shish', () => {
  it('o‘chiq bo‘lsa rad etadi; sana va rasm tekshiriladi', async () => {
    await expect(
      make(false).service.faceSearch(link, { date: '2014-03-15' }, photo),
    ).rejects.toThrow('yoqilmagan');
    const { service } = make();
    await expect(
      service.faceSearch(link, { date: '15.03.2014' }, photo),
    ).rejects.toThrow('sana');
    await expect(
      service.faceSearch(link, { date: '2014-03-15' }, undefined),
    ).rejects.toThrow('rasm');
  });

  it('aniq mos kelsa: topilgan farzand qaytadi va tasdiqlanganda qo‘shiladi', async () => {
    const { service, face } = make();
    face.match.mockResolvedValue({
      status: 'MATCHED',
      personId: 9,
      name: 'Karimov Aziz',
      candidates: 3,
      best: 88,
    });
    const found = await service.faceSearch(link, { date: '2014-03-15' }, photo);
    expect(found).toMatchObject({
      status: 'MATCHED',
      matched: { personId: 9, name: 'Karimov Aziz' },
    });
    expect(face.match).toHaveBeenCalledWith(
      photo.buffer,
      '2014-03-15',
      expect.objectContaining({ telegramUserId: 555, phoneKey: '931234567' }),
    );
    await expect(
      service.faceConfirm(link, { personId: 9, relation: 'MOTHER' }),
    ).resolves.toEqual({ added: true });
    expect(face.attachChild).toHaveBeenCalledWith(
      9,
      'MOTHER',
      '931234567',
      'FACE',
      null,
      null,
      expect.anything(),
    );
    expect(face.recordPick).not.toHaveBeenCalled();
  });

  it('ishonchsiz natija: nomzodlar qaytadi; faqat ro‘yxatdagini tanlash mumkin va tanlov yoziladi', async () => {
    const { service, face } = make();
    face.match.mockResolvedValue({
      status: 'NOT_MATCHED',
      candidates: 2,
      top: [
        { personId: 9, name: 'Karimov Aziz', className: '5-A', percent: 41 },
        { personId: 12, name: 'Valiyev Sardor', className: null, percent: 37 },
      ],
    });
    const found = await service.faceSearch(link, { date: '2014-03-15' }, photo);
    expect(found.candidates).toHaveLength(2);
    expect(found.matched).toBeNull();
    await expect(
      service.faceConfirm(link, { personId: 777, relation: 'FATHER' }),
    ).rejects.toThrow('tanlab bo‘lmaydi');
    await service.faceConfirm(link, { personId: 12, relation: 'FATHER' });
    expect(face.recordPick).toHaveBeenCalledWith(
      expect.objectContaining({ telegramUserId: 555 }),
      '2014-03-15',
      expect.objectContaining({ personId: 12 }),
    );
    expect(face.attachChild).toHaveBeenCalledWith(
      12,
      'FATHER',
      '931234567',
      'FACE_PICK',
      null,
      null,
      expect.anything(),
    );
  });

  it('qidiruvsiz tasdiqlab bo‘lmaydi; boshqa raqam bor bo‘lsa xabar beradi', async () => {
    const { service, face } = make();
    await expect(
      service.faceConfirm(link, { personId: 9, relation: 'FATHER' }),
    ).rejects.toThrow('muddati');
    face.match.mockResolvedValue({
      status: 'MATCHED',
      personId: 9,
      name: 'A B',
      candidates: 1,
      best: 90,
    });
    face.attachChild.mockResolvedValue('OCCUPIED');
    await service.faceSearch(link, { date: '2014-03-15' }, photo);
    await expect(
      service.faceConfirm(link, { personId: 9, relation: 'FATHER' }),
    ).rejects.toThrow('boshqa ota-ona raqami');
  });
});
