jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import { BadRequestException, ValidationPipe } from '@nestjs/common';

import {
  FaceAiBackfillApplyDto,
  FaceAiBackfillDto,
} from './faceai-backfill.controller';

// main.ts dagi global pipe bilan bir xil sozlama.
const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const preview = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: FaceAiBackfillDto });
const apply = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: FaceAiBackfillApplyDto });

describe('FaceAiBackfillDto', () => {
  const range = { from: '2026-12-01', to: '2026-12-05' };

  it('to‘g‘ri so‘rovni qabul qiladi', async () => {
    await expect(preview(range)).resolves.toMatchObject(range);
    await expect(
      preview({ ...range, utcOffsetMinutes: 0 }),
    ).resolves.toMatchObject({ utcOffsetMinutes: 0 });
    await expect(
      preview({ ...range, utcOffsetMinutes: -330 }),
    ).resolves.toBeDefined();
  });

  it('noto‘g‘ri sana va UTC farqini rad etadi', async () => {
    for (const body of [
      {},
      { from: '2026-12-01' },
      { from: '01.12.2026', to: '2026-12-05' },
      { ...range, utcOffsetMinutes: 901 },
      { ...range, utcOffsetMinutes: -721 },
      { ...range, utcOffsetMinutes: 1.5 },
      { ...range, utcOffsetMinutes: '300' },
      { ...range, extra: 1 },
    ]) {
      await expect(preview(body)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('FaceAiBackfillApplyDto', () => {
  const body = {
    from: '2026-12-01',
    to: '2026-12-05',
    confirm: 'BACKFILL_FACEAI_EVENTS',
  };

  it('tasdiqlash bilan qabul qilinadi', async () => {
    await expect(apply(body)).resolves.toMatchObject(body);
    await expect(
      apply({ ...body, acceptUnverified: true, utcOffsetMinutes: 300 }),
    ).resolves.toMatchObject({ acceptUnverified: true });
  });

  it('tasdiqlashsiz yoki noto‘g‘ri tasdiq bilan rad etiladi', async () => {
    await expect(
      apply({ from: body.from, to: body.to }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(apply({ ...body, confirm: 'yes' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      apply({ ...body, acceptUnverified: 'true' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
