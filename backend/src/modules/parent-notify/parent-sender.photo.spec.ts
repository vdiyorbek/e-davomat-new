jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ParentSenderService } from './parent-sender.service';

const ROOT = join(process.cwd(), 'uploads', 'attendance', 'sender-photo-test');

function build(event: Record<string, unknown> | null, profile: Buffer | Error) {
  const dataSource = {
    query: jest.fn(() => Promise.resolve(event ? [event] : [])),
  };
  const photos = {
    read: jest.fn(() =>
      profile instanceof Error
        ? Promise.reject(profile)
        : Promise.resolve(profile),
    ),
  };
  return new ParentSenderService(
    dataSource as never,
    {} as never,
    photos as never,
    {} as never,
    { getInt: () => 8 } as never,
  );
}

describe('Xabar rasmi: turniket rasmi yoki profil rasmi', () => {
  const eventFile = Buffer.from('EVENT-PHOTO');
  const profile = Buffer.from('PROFILE-PHOTO');
  const now = new Date();

  beforeAll(async () => {
    await mkdir(ROOT, { recursive: true });
    await writeFile(join(ROOT, 'e.jpg'), eventFile);
  });
  afterAll(() => rm(ROOT, { recursive: true, force: true }));

  const downloaded = (show: number) => ({
    photoPath: 'uploads/attendance/sender-photo-test/e.jpg',
    photoStatus: 'DOWNLOADED',
    showPhotos: show,
  });

  it('maktabda terminal rasmi yoqilgan bo‘lsa — turniket olgan rasm yuboriladi', async () => {
    const result = await build(downloaded(1), profile).resolvePhoto(
      'ARRIVED',
      { eventId: '55' },
      1,
      now,
    );
    expect(result.source).toBe('EVENT');
    expect(result.photo?.toString()).toBe('EVENT-PHOTO');
  });

  it('terminal rasmi o‘chirilgan bo‘lsa — o‘quvchining profil rasmi', async () => {
    const result = await build(downloaded(0), profile).resolvePhoto(
      'LEFT',
      { eventId: '55' },
      1,
      now,
    );
    expect(result.source).toBe('PROFILE');
    expect(result.photo?.toString()).toBe('PROFILE-PHOTO');
  });

  it('turniket rasmi hali yuklanmagan va xabar yangi — kutadi', async () => {
    const pending = { photoPath: null, photoStatus: 'PENDING', showPhotos: 1 };
    const result = await build(pending, profile).resolvePhoto(
      'ARRIVED',
      { eventId: '55' },
      1,
      now,
    );
    expect(result.wait).toBe(true);
    expect(result.photo).toBeNull();
  });

  it('3 daqiqadan keyin ham yuklanmagan bo‘lsa — profil rasmi va izoh', async () => {
    const pending = { photoPath: null, photoStatus: 'PENDING', showPhotos: 1 };
    const old = new Date(Date.now() - 4 * 60_000);
    const result = await build(pending, profile).resolvePhoto(
      'ARRIVED',
      { eventId: '55' },
      1,
      old,
    );
    expect(result.wait).toBe(false);
    expect(result.source).toBe('PROFILE');
    expect(result.note).toContain('Turniket rasmi mavjud emas');
  });

  it('kelmadi xabarida hodisa yo‘q — profil rasmi', async () => {
    const result = await build(null, profile).resolvePhoto(
      'ABSENT',
      {},
      1,
      now,
    );
    expect(result.source).toBe('PROFILE');
  });

  it('ariza natijasiga rasm qo‘shilmaydi', async () => {
    const result = await build(null, profile).resolvePhoto(
      'EXCUSE',
      {},
      1,
      now,
    );
    expect(result.photo).toBeNull();
    expect(result.source).toBeNull();
  });

  it('jurnalda turniket rasmi qayta ko‘rsatiladi (prefer=EVENT), profilga o‘tmaydi', async () => {
    const missing = { photoPath: null, photoStatus: 'MISSING', showPhotos: 0 };
    const result = await build(missing, profile).resolvePhoto(
      'ARRIVED',
      { eventId: '55' },
      1,
      now,
      'EVENT',
    );
    expect(result.photo).toBeNull();
  });
});
