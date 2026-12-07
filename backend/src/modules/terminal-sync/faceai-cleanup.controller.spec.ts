jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => undefined,
}));

import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { FaceAiDeleteDto } from './faceai-cleanup.controller';

// main.ts dagi global pipe bilan bir xil sozlama.
const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const check = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: FaceAiDeleteDto });

describe('FaceAiDeleteDto', () => {
  const confirm = 'DELETE_FACEAI_PERSONS';

  it('to‘g‘ri so‘rovlarni qabul qiladi', async () => {
    await expect(
      check({ scope: 'STALE', expectedCount: 25, confirm }),
    ).resolves.toMatchObject({ scope: 'STALE', expectedCount: 25 });
    await expect(
      check({ scope: 'ALL', expectedCount: 0, confirm }),
    ).resolves.toBeDefined();
    await expect(
      check({ scope: 'ONE', pnfl: '12345678901234', confirm }),
    ).resolves.toMatchObject({ scope: 'ONE', pnfl: '12345678901234' });
  });

  it('tasdiqlash so‘zisiz rad etiladi', async () => {
    await expect(
      check({ scope: 'ALL', expectedCount: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      check({ scope: 'ALL', expectedCount: 5, confirm: 'yes' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('noto‘g‘ri rejim, PNFL yoki son rad etiladi', async () => {
    await expect(
      check({ scope: 'EVERYTHING', expectedCount: 5, confirm }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      check({ scope: 'ONE', pnfl: '123', confirm }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ scope: 'ONE', confirm })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(check({ scope: 'STALE', confirm })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      check({ scope: 'STALE', expectedCount: -1, confirm }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      check({ scope: 'STALE', expectedCount: 1.5, confirm }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ortiqcha maydonlarni rad etadi', async () => {
    await expect(
      check({ scope: 'ALL', expectedCount: 5, confirm, force: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
