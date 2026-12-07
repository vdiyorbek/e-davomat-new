import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BadRequestException, NotFoundException } from '@nestjs/common';

import { Person, PersonGender } from '../persons/person.entity';
import { TerminalBrand } from './enums/terminal-brand.enum';
import { FaceAiSyncService } from './faceai-sync.service';
import { FaceAiConnectError } from './faceai.http';
import { FaceAiService } from './faceai.service';
import type { Terminal } from './terminal.entity';
import {
  makeFakeJpeg,
  startFakeCamera,
} from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakeCameraOptions,
  FakePerson,
} from './testing/faceai-fake-camera.testkit';

const VERSION = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const pnflOf = (id: number) => String(30_101_900_000_000 + id);

/** Kameradagi ID: PNFL oldiga `P` qo‘yiladi. */
const cameraId = (id: number) => `P${pnflOf(id)}`;

function person(id: number, over: Partial<Person> = {}): Person {
  return {
    id,
    pnfl: pnflOf(id),
    firstName: 'Ali',
    lastName: 'Valiyev',
    middleName: 'Karim o‘g‘li',
    gender: PersonGender.MALE,
    photoUrl: `/api/persons/${id}/photo?v=${VERSION(id)}`,
    deletedAt: null,
    ...over,
  } as Person;
}

/** TypeORM so‘rov quruvchisini taqlid qiladi: zanjir davom etadi, natija oxirida. */
function membershipsQuery(
  candidates: Person[],
  overview: Array<{ total: string; withPhoto: string }> = [],
) {
  let skip = 0;
  let take = Number.POSITIVE_INFINITY;
  const conditions: Array<[string, unknown]> = [];
  const chain: Record<string, jest.Mock> = {};
  for (const name of [
    'innerJoin',
    'innerJoinAndSelect',
    'select',
    'addSelect',
    'where',
    'andWhere',
    'orderBy',
  ]) {
    chain[name] = jest.fn((sql: string, params?: unknown) => {
      conditions.push([sql, params]);
      return chain;
    });
  }
  chain.skip = jest.fn((value: number) => {
    skip = value;
    return chain;
  });
  chain.take = jest.fn((value: number) => {
    take = value;
    return chain;
  });
  chain.getCount = jest.fn(() => Promise.resolve(candidates.length));
  chain.getMany = jest.fn(() =>
    Promise.resolve(
      candidates.slice(skip, skip + take).map((row) => ({ person: row })),
    ),
  );
  chain.getRawMany = jest.fn(() => Promise.resolve(overview));
  return { chain, conditions };
}

/** Hech kim tinglamaydigan port: unga ulanish darhol rad etiladi. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe('FaceAiSyncService', () => {
  let camera: FakeCamera;
  /** Saqlangan rasmlar (diskdagi fayl o‘rniga): rasm manzili → JPEG. */
  const photos = new Map<string, Buffer>();

  const addCalls = () =>
    camera.calls.filter((call) => call.path === '/person/add2');

  interface Setup {
    cameraOptions?: FakeCameraOptions;
    initial?: FakePerson[];
    people?: Person[];
    /** `null` — bazada bunday terminal yo‘q. */
    terminal?: Partial<Terminal> | null;
    overview?: Array<{ total: string; withPhoto: string }>;
  }

  async function setup(options: Setup = {}) {
    camera = await startFakeCamera(
      options.initial ?? [],
      options.cameraOptions,
    );
    const faceAi = new FaceAiService();
    jest
      .spyOn(faceAi, 'readPersonPhoto')
      .mockImplementation((url: string | null) =>
        Promise.resolve(photos.get(url ?? '') ?? null),
      );

    const people = options.people ?? [];
    const terminal: Terminal | null =
      options.terminal === null
        ? null
        : {
            ...camera.terminal,
            brand: TerminalBrand.FACEAI,
            isActive: true,
            archivedAt: null,
            ...options.terminal,
          };
    const query = membershipsQuery(people, options.overview);
    const service = new FaceAiSyncService(
      { findOneBy: jest.fn(() => Promise.resolve(terminal)) } as never,
      { createQueryBuilder: jest.fn(() => query.chain) } as never,
      {
        findOneBy: jest.fn(({ id }: { id: number }) =>
          Promise.resolve(people.find((item) => item.id === id) ?? null),
        ),
      } as never,
      faceAi,
    );
    return { service, query, people };
  }

  /** Har bir shaxsga o‘ziga xos (hajmi farqli) JPEG biriktiradi. */
  const withPhotos = (people: Person[]) => {
    for (const item of people) {
      photos.set(item.photoUrl!, makeFakeJpeg(1024 + item.id));
    }
    return people;
  };

  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => person(index + 1));

  beforeEach(() => photos.clear());
  afterEach(async () => {
    jest.restoreAllMocks();
    await camera?.close();
  });

  describe('syncPerson', () => {
    it('shaxsni kameraga P+PNFL, “Familiya Ism” va jins bilan yozadi; rasm aynan o‘sha', async () => {
      const people = withPhotos([
        person(1),
        person(2, {
          gender: PersonGender.FEMALE,
          lastName: 'Aliyeva',
          firstName: 'Vali',
        }),
        person(3, { gender: null }),
      ]);
      const { service } = await setup({ people });

      await expect(service.syncPerson(7, 1)).resolves.toBe('SYNCED');
      await expect(service.syncPerson(7, 2)).resolves.toBe('SYNCED');
      await expect(service.syncPerson(7, 3)).resolves.toBe('SYNCED');

      expect([...camera.persons.keys()]).toEqual([
        cameraId(1),
        cameraId(2),
        cameraId(3),
      ]);
      const first = camera.persons.get(cameraId(1))!;
      expect(first.username).toBe('Valiyev Ali');
      expect(first.sex).toBe(1);
      expect(first.photo?.equals(photos.get(people[0].photoUrl!)!)).toBe(true);
      expect(camera.persons.get(cameraId(2))).toMatchObject({
        username: 'Aliyeva Vali',
        sex: 2,
      });
      // Jinsi ko‘rsatilmagan shaxs erkak sifatida yoziladi (kamera maydoni majburiy).
      expect(camera.persons.get(cameraId(3))?.sex).toBe(1);
    });

    it('avval o‘chiradi, keyin yozadi: takroriy ID’ni rad etadigan kamerada qayta yuklash ham ishlaydi', async () => {
      const people = withPhotos([person(1)]);
      const { service } = await setup({
        people,
        cameraOptions: { rejectDuplicateAdd: true },
      });

      await service.syncPerson(7, 1);
      // Ism o‘zgargan: kameradagi yozuv yangilanishi va bittadan ortiq bo‘lmasligi kerak.
      people[0].lastName = 'Valiyev-Yangi';
      await expect(service.syncPerson(7, 1)).resolves.toBe('SYNCED');

      expect(camera.persons.size).toBe(1);
      expect(camera.persons.get(cameraId(1))?.username).toBe(
        'Valiyev-Yangi Ali',
      );
      expect(camera.calls.map((call) => call.path)).toEqual([
        '/person/delete',
        '/person/add2',
        '/person/delete',
        '/person/add2',
      ]);
    });

    it('uzun kirill ismni belgi o‘rtasidan kesmay 31 baytgacha qisqartiradi (kamera 32 baytdan uzunini rad etadi)', async () => {
      const people = withPhotos([
        person(1, { lastName: 'Ғуломжонов', firstName: 'Ўткирбекжон' }),
      ]);
      const { service } = await setup({ people });

      await expect(service.syncPerson(7, 1)).resolves.toBe('SYNCED');

      const stored = camera.persons.get(cameraId(1))!.username;
      expect(Buffer.byteLength(stored, 'utf8')).toBeLessThanOrEqual(31);
      expect(stored).not.toContain('�');
      expect('Ғуломжонов Ўткирбекжон'.startsWith(stored)).toBe(true);
    });

    it('rasmi yo‘q shaxsga NO_PHOTO deydi va kameraga hech narsa yubormaydi', async () => {
      const { service } = await setup({ people: [person(1)] }); // rasm yo‘q

      await expect(service.syncPerson(7, 1)).resolves.toBe('NO_PHOTO');

      expect(camera.calls).toHaveLength(0);
      expect(camera.persons.size).toBe(0);
    });

    it('256 KB dan katta rasmni kameraga yubormaydi', async () => {
      const people = [person(1)];
      photos.set(people[0].photoUrl!, Buffer.alloc(300 * 1024, 1));
      const { service } = await setup({ people });

      await expect(service.syncPerson(7, 1)).rejects.toThrow('256 KB');

      expect(camera.calls).toHaveLength(0);
    });

    it.each([
      [9, 'result=9'],
      [8, 'result=8'],
    ] as const)(
      'kamera rad etsa (result=%i) xatoni tashlaydi — navbat qayta urinadi',
      async (code, text) => {
        const people = withPhotos([person(1)]);
        const { service } = await setup({
          people,
          cameraOptions: { rejectAdd: code },
        });

        await expect(service.syncPerson(7, 1)).rejects.toThrow(text);
        expect(camera.persons.size).toBe(0);
      },
    );

    it('kamera o‘chiq bo‘lsa ulanish xatosini tashlaydi', async () => {
      const people = withPhotos([person(1)]);
      const { service } = await setup({
        people,
        terminal: { port: await closedPort() },
      });

      await expect(service.syncPerson(7, 1)).rejects.toBeInstanceOf(
        FaceAiConnectError,
      );
    });

    describe('tekshiruvlar (kameraga hech narsa yozilmaydi)', () => {
      const people = () =>
        withPhotos([person(1), person(2, { deletedAt: new Date() })]);

      it('terminal bazada yo‘q → 404', async () => {
        const { service } = await setup({ people: people(), terminal: null });
        await expect(service.syncPerson(7, 1)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(camera.calls).toHaveLength(0);
      });

      it.each([
        ['Hikvision terminali', { brand: TerminalBrand.HIKVISION }],
        ['nofaol terminal', { isActive: false }],
        ['arxivlangan terminal', { archivedAt: new Date() }],
      ] as const)('%s → 400', async (_name, terminal) => {
        const { service } = await setup({ people: people(), terminal });
        await expect(service.syncPerson(7, 1)).rejects.toBeInstanceOf(
          BadRequestException,
        );
        expect(camera.calls).toHaveLength(0);
      });

      it('o‘chirilgan yoki mavjud bo‘lmagan shaxs → 404', async () => {
        const { service } = await setup({ people: people() });
        await expect(service.syncPerson(7, 2)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await expect(service.syncPerson(7, 99)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(camera.calls).toHaveLength(0);
      });
    });
  });

  describe('sync (to‘g‘ridan-to‘g‘ri paket)', () => {
    it('paketlab yuklaydi: rasmsizni o‘tkazadi, rad etilganini xatolar ro‘yxatiga qo‘yadi, qolganini yozadi', async () => {
      const people = withPhotos(many(8));
      photos.delete(people[2].photoUrl!); // 3-shaxsda rasm fayli yo‘q
      const { service } = await setup({
        people,
        cameraOptions: { rejectAddFaceIds: [cameraId(5)] },
      });

      const first = await service.sync(7, { limit: 5 });
      expect(first).toMatchObject({
        terminalId: 7,
        processed: 5,
        totalCandidates: 8,
        nextOffset: 5,
        added: 3, // 1, 2, 4
        skippedNoPhoto: 1, // 3
        failed: 1, // 5
      });
      expect(first.errors).toHaveLength(1);
      expect(first.errors[0]).toMatchObject({
        personId: 5,
        pnfl: pnflOf(5),
      });
      expect(first.errors[0].message).toContain('result=9');

      const second = await service.sync(7, { limit: 5, offset: 5 });
      expect(second).toMatchObject({
        processed: 3,
        nextOffset: null,
        added: 3, // 6, 7, 8
        skippedNoPhoto: 0,
        failed: 0,
      });

      expect([...camera.persons.keys()].sort()).toEqual(
        [1, 2, 4, 6, 7, 8].map(cameraId).sort(),
      );
    });

    it('parallel ishchilar: ko‘p shaxsda hisoblagichlar buzilmaydi, har biri aynan bir marta yoziladi', async () => {
      const people = withPhotos(many(30));
      const { service } = await setup({
        people,
        cameraOptions: { addDelayMs: 5 },
      });

      const report = await service.sync(7, { limit: 300 });

      expect(report).toMatchObject({
        processed: 30,
        added: 30,
        failed: 0,
        skippedNoPhoto: 0,
        nextOffset: null,
      });
      expect(camera.persons.size).toBe(30);
      expect(addCalls()).toHaveLength(30);
    });

    it('chegaralarni qo‘llaydi: limit 1..300, offset ≥ 0, tanlangan shaxslar ro‘yxati', async () => {
      const { service, query } = await setup({ people: withPhotos(many(8)) });

      await service.sync(7, { limit: 0, offset: -5 });
      expect(query.chain.take).toHaveBeenLastCalledWith(1);
      expect(query.chain.skip).toHaveBeenLastCalledWith(0);

      await service.sync(7, { limit: 100_000 });
      expect(query.chain.take).toHaveBeenLastCalledWith(300);

      await service.sync(7, { personIds: [2, 4] });
      expect(query.conditions).toContainEqual([
        'p.id IN (:...ids)',
        { ids: [2, 4] },
      ]);
    });

    it('kamera butunlay o‘chiq bo‘lsa har bir shaxs xatoga tushadi, paket tugaydi', async () => {
      const { service } = await setup({
        people: withPhotos(many(8)),
        terminal: { port: await closedPort() },
      });

      const report = await service.sync(7, { limit: 300 });

      expect(report).toMatchObject({ processed: 8, added: 0, failed: 8 });
      expect(report.errors).toHaveLength(8);
    });
  });

  describe('overview va status', () => {
    it('overview: maktabdagi jami va rasmi borlar sonini sonlarga aylantiradi', async () => {
      const { service } = await setup({
        overview: [{ total: '120', withPhoto: '87' }],
      });

      await expect(service.overview(7)).resolves.toEqual({
        schoolPersons: 120,
        withPhoto: 87,
      });
    });

    it('status: kamera javob bersa — tirik va undagi shaxslar soni', async () => {
      const { service } = await setup({
        initial: [
          { faceId: cameraId(1), username: 'A' },
          { faceId: cameraId(2), username: 'B' },
        ],
      });

      await expect(service.status(7)).resolves.toMatchObject({
        terminalId: 7,
        reachable: true,
        personsOnCamera: 2,
        mac: '00:1f:aa:00:11:22',
      });
    });

    it('status: kamera javob bermasa — sababi bilan', async () => {
      const { service } = await setup({
        terminal: { port: await closedPort() },
      });

      const status = await service.status(7);

      expect(status).toMatchObject({
        terminalId: 7,
        reachable: false,
        personsOnCamera: null,
      });
      expect((status as { error?: string }).error).toMatch(/ulanib bo‘lmadi/);
    });
  });
});

describe('FaceAiService.readPersonPhoto', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'faceai-photo-'));
    await mkdir(join(dir, 'uploads', 'persons'), { recursive: true });
    jest.spyOn(process, 'cwd').mockReturnValue(dir);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('saqlangan rasmni uuid bo‘yicha o‘qiydi; fayl yo‘q yoki manzil noto‘g‘ri bo‘lsa — null', async () => {
    const jpeg = makeFakeJpeg(3000);
    await writeFile(join(dir, 'uploads', 'persons', `${VERSION(1)}.jpg`), jpeg);
    const service = new FaceAiService();

    await expect(
      service.readPersonPhoto(`/api/persons/1/photo?v=${VERSION(1)}`),
    ).resolves.toEqual(jpeg);
    await expect(
      service.readPersonPhoto(`/api/persons/2/photo?v=${VERSION(2)}`),
    ).resolves.toBeNull();
    await expect(
      service.readPersonPhoto('/api/persons/1/photo'),
    ).resolves.toBeNull();
    await expect(service.readPersonPhoto(null)).resolves.toBeNull();
    // Katalogdan chiqib ketishga urinish: faqat uuid belgilari qabul qilinadi.
    await expect(
      service.readPersonPhoto('/api/persons/1/photo?v=../../../../etc/passwd'),
    ).resolves.toBeNull();
  });
});
