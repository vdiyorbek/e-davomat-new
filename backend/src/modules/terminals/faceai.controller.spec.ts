import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { FaceAiClockSyncDto, FaceAiSettingsDto } from './faceai.controller';

// main.ts dagi global pipe bilan bir xil sozlama.
const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const parse = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: FaceAiClockSyncDto });

describe('FaceAiClockSyncDto', () => {
  it('bo‘sh tana va acceptLargeDrift (mantiqiy) qabul qilinadi', async () => {
    await expect(parse({})).resolves.toBeInstanceOf(FaceAiClockSyncDto);
    await expect(parse({ acceptLargeDrift: true })).resolves.toMatchObject({
      acceptLargeDrift: true,
    });
    await expect(parse({ acceptLargeDrift: false })).resolves.toMatchObject({
      acceptLargeDrift: false,
    });
  });

  it('mantiqiy bo‘lmagan qiymat va begona maydonlar rad etiladi', async () => {
    for (const body of [
      { acceptLargeDrift: 'true' },
      { acceptLargeDrift: 1 },
      { dateTime: '1780000000000' },
    ]) {
      await expect(parse(body)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

describe('FaceAiSettingsDto', () => {
  const token = 'a1'.repeat(32);
  const url = `http://10.10.11.14:3001/api/faceai-push/${token}`;
  const parse = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: FaceAiSettingsDto });

  it('to‘g‘ri sozlamalarni qabul qiladi', async () => {
    await expect(
      parse({
        uploadType: 0,
        recognitionIntervalSeconds: 10,
        voice: 'off',
        pushTokenUrl: url,
        heartbeatSeconds: 30,
      }),
    ).resolves.toMatchObject({
      uploadType: 0,
      voice: 'off',
      pushTokenUrl: url,
    });
    await expect(parse({ uploadType: 2 })).resolves.toBeDefined();
    await expect(parse({})).resolves.toBeDefined();
  });

  it('noto‘g‘ri qiymat va begona maydonlarni rad etadi', async () => {
    for (const body of [
      { uploadType: 1 },
      { uploadType: '0' },
      { recognitionIntervalSeconds: 0 },
      { recognitionIntervalSeconds: 121 },
      { recognitionIntervalSeconds: 2.5 },
      { voice: 'maybe' },
      { voice: true },
      { heartbeatSeconds: 4 },
      { heartbeatSeconds: 601 },
      { pushTokenUrl: 'http://10.10.11.14:3001/api/faceai-push/short' },
      { pushTokenUrl: `http://10.10.11.14:3001/api/hikvision-push/${token}` },
      { pushTokenUrl: `javascript:alert(1)//api/faceai-push/${token}` },
      { sensorOut: 0 },
      { url },
    ]) {
      await expect(parse(body)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});
