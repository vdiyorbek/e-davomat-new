import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';

import { truncateUtf8 } from './faceai-sync.service';
import {
  extractJsonBody,
  FaceAiService,
  firstJsonObject,
  normalizeMac,
  parseLenientJson,
} from './faceai.service';
import { FaceAiConnectError } from './faceai.http';
import type { Terminal } from './terminal.entity';
import { pnflFromCameraFaceId } from './faceai.service';
import { startFakeCamera } from './testing/faceai-fake-camera.testkit';
import type {
  FakeCamera,
  FakePerson,
  FakeRecord,
} from './testing/faceai-fake-camera.testkit';

describe('truncateUtf8', () => {
  it('belgini yarmida kesmaydi', () => {
    expect(truncateUtf8('Abdullayev Oʻtkir', 31)).toBe('Abdullayev Oʻtkir');
    const long = 'Ғ'.repeat(40); // har biri 2 bayt
    const cut = truncateUtf8(long, 31);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(31);
    expect(cut).toBe('Ғ'.repeat(15));
  });
});

describe('FaceAiService', () => {
  let server: Server;
  let terminal: Terminal;
  const calls: Array<{
    method: string;
    url: string;
    type: string;
    body: string;
  }> = [];
  let addResult = 1;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        calls.push({
          method: req.method ?? '',
          url: req.url ?? '',
          type: String(req.headers['content-type']),
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/person/totalCount') {
          res.end('{"data":"42","success":true,"result":1}');
        } else if (req.url === '/device/info/mac') {
          res.end(
            '{"data":{"WLAN_MAC":"","NET_MAC":"00:1F:AA:02:BB:26"},"mac":"00:1f:aa:02:bb:26","msg":"获取成功!","result":1,"success":true}',
          );
        } else if (req.url === '/person/query/part') {
          res.end(
            JSON.stringify({
              data: [
                {
                  faceId: 'P12345678901234',
                  username: 'Test Ism',
                  idcard: '4001234567',
                  picture: 'A'.repeat(200),
                },
              ],
              result: 1,
              success: true,
            }),
          );
        } else if (req.url === '/person/add2') {
          res.end(
            JSON.stringify({ result: addResult, success: addResult === 1 }),
          );
        } else {
          res.end('{"result":1,"success":true}');
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    terminal = {
      protocol: 'HTTP',
      host: '127.0.0.1',
      port: (server.address() as AddressInfo).port,
    } as Terminal;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(() => {
    calls.length = 0;
    addResult = 1;
  });

  const service = new FaceAiService();

  it('kameradagi shaxslar sonini o‘qiydi', async () => {
    await expect(service.getTotalCount(terminal)).resolves.toBe(42);
  });

  it('MAC manzilni tanasiz GET bilan o‘qiydi', async () => {
    await expect(service.getDeviceInfo(terminal)).resolves.toEqual({
      mac: '00:1f:aa:02:bb:26',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/device/info/mac' });
    expect(calls[0].body).toBe('');
  });

  it('ping: MAC javob bersa shaxslar sonini so‘ramaydi', async () => {
    await expect(service.ping(terminal)).resolves.toEqual({
      via: 'mac',
      mac: '00:1f:aa:02:bb:26',
      personsOnCamera: null,
    });
    expect(calls.map((c) => c.url)).toEqual(['/device/info/mac']);
  });

  it('diagnose: portlar va so‘rovlar natijasi, shaxsiy ma’lumotlar yashirilgan', async () => {
    const report = await service.diagnose(terminal);

    expect(report.ports[0]).toMatchObject({
      port: terminal.port,
      configured: true,
    });
    expect(report.ports[0].probe.replied).toBe(true);
    expect(report.apiPort).toBe(terminal.port);
    expect(report.items.map((item) => item.key)).toEqual([
      'mac',
      'macPost',
      'countEmpty',
      'countBody',
      'faceCount',
      'persons',
      'time',
      'records',
      'recordsTime',
      'setup',
      'stability',
      'snapshot',
    ]);
    // Barqarorlik: 8 ta ketma-ket yengil so‘rovning hammasi JSON (bu soxta serverda oqim yo‘q).
    const stability = report.items.find((item) => item.key === 'stability')!;
    expect(stability).toMatchObject({
      port: terminal.port,
      method: 'GET',
      path: '/device/info/mac',
    });
    expect(stability.probe).toMatchObject({
      replied: true,
      success: true,
      result: 8,
      rows: 8,
      stream: false,
      error: null,
    });
    // Voqealarni tiklash ishlatadigan so‘rov: keng vaqt oralig‘i, bo‘sh joy %20 bilan, 2 ta yozuv.
    expect(calls.find((c) => c.url === '/person/record/query/time')?.body).toBe(
      'start_time=2000-01-01%2000%3A00%3A00&end_time=2037-12-31%2023%3A59%3A59&page_index=0&page_size=2&page_count=2&upload=0',
    );
    // Bu soxta server rasm o‘rniga JSON qaytaradi: kadr tekshiruvi “rasm emas” deb sabab ko‘rsatadi.
    const snapshot = report.items.find((item) => item.key === 'snapshot')!;
    expect(snapshot).toMatchObject({
      method: 'GET',
      path: '/cgi-bin/snapshot.cgi',
    });
    expect(snapshot.probe.replied).toBe(false);
    expect(snapshot.probe.bytes).toBeGreaterThan(0);
    expect(snapshot.probe.error).toContain('JPEG kadr qaytarmadi');
    const persons = report.items.find((item) => item.key === 'persons')!;
    expect(persons.probe.preview).toContain('**********1234');
    expect(persons.probe.preview).toContain('"username":"***"');
    expect(persons.probe.preview).not.toContain('12345678901234');
    expect(persons.probe.preview).not.toContain('Test Ism');
    // `success` va qaytgan qatorlar soni ajratiladi: ro‘yxatda `result` — jami son, muvaffaqiyat kodi emas.
    expect(persons.probe).toMatchObject({ success: true, rows: 1 });
    // Faqat-o‘qish: o‘chirish/qo‘shish so‘rovlari yuborilmaydi.
    const urls = calls.map((c) => c.url);
    expect(urls).not.toContain('/person/delete');
    expect(urls).not.toContain('/person/add2');
  });

  describe('diagnose: ro‘yxat so‘rovlarida result — kameradagi jami son', () => {
    let camera: FakeCamera | undefined;
    afterEach(async () => {
      await camera?.close();
      camera = undefined;
    });

    const persons = (count: number): FakePerson[] =>
      Array.from({ length: count }, (_, index) => ({
        faceId: `P${String(index).padStart(14, '0')}`,
        username: `Ism ${index}`,
      }));
    const records = (count: number): FakeRecord[] =>
      Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        faceId: `P${String(index).padStart(14, '0')}`,
        datetime: `2026-12-05 08:${String(index).padStart(2, '0')}:00`,
      }));

    it('1024 shaxs bor kamerada: result=1024, 3 qator, success=true (rad etilmagan)', async () => {
      camera = await startFakeCamera(persons(1024), { records: records(11) });
      const report = await new FaceAiService().diagnose(camera.terminal);

      const list = report.items.find((item) => item.key === 'persons')!;
      expect(list.probe).toMatchObject({
        replied: true,
        result: 1024,
        success: true,
        rows: 3,
      });
      const range = report.items.find((item) => item.key === 'recordsTime')!;
      expect(range.probe).toMatchObject({
        replied: true,
        result: 11,
        success: true,
        rows: 2,
      });
    });

    it('kamera yozuvlar so‘rovini rad etsa: success=false', async () => {
      camera = await startFakeCamera(persons(2), { rejectRecords: true });
      const report = await new FaceAiService().diagnose(camera.terminal);

      const range = report.items.find((item) => item.key === 'recordsTime')!;
      expect(range.probe).toMatchObject({
        replied: true,
        result: 0,
        success: false,
        rows: null,
      });
    });
  });

  it('shaxsni avval o‘chirib, keyin add2 bilan yozadi (xom JSON, urlencoded sarlavha)', async () => {
    await service.upsertPerson(terminal, {
      faceId: '12345678901234',
      name: 'Test Ism',
      photo: Buffer.alloc(200, 1),
      sex: 2,
    });

    expect(calls.map((c) => c.url)).toEqual(['/person/delete', '/person/add2']);
    // Kameraga harf prefiksi bilan yuboriladi (sof raqamli ID songa aylanib ketmasligi uchun).
    expect(calls[0].body).toBe('faceId=P12345678901234');
    expect(calls[1].type).toBe('application/x-www-form-urlencoded');
    const sent = JSON.parse(calls[1].body) as Record<string, unknown>;
    expect(sent).toMatchObject({
      faceId: 'P12345678901234',
      username: 'Test Ism',
      sex: 2,
      state: 1,
      recg_mode: 1,
    });
    expect(typeof sent.picture).toBe('string');
  });

  it('result=9 va 8 uchun tushunarli xato qaytaradi', async () => {
    addResult = 9;
    await expect(
      service.upsertPerson(terminal, {
        faceId: '12345678901234',
        name: 'X',
        photo: Buffer.alloc(200, 1),
      }),
    ).rejects.toThrow('result=9');
  });

  it('noto‘g‘ri faceId va katta rasmni yubormaydi', async () => {
    await expect(
      service.upsertPerson(terminal, {
        faceId: 'ф'.repeat(5),
        name: 'X',
        photo: Buffer.alloc(10),
      }),
    ).rejects.toThrow('faceId');
    await expect(
      service.upsertPerson(terminal, {
        faceId: '1',
        name: 'X',
        photo: Buffer.alloc(300 * 1024),
      }),
    ).rejects.toThrow('256 KB');
    expect(calls).toHaveLength(0);
  });
});

describe('nostandart HTTP javobli kamera', () => {
  it('extractJsonBody: holat satri bor/yo‘q, JSONni ajratadi', () => {
    expect(
      extractJsonBody(
        Buffer.from('HTTP/1.1 200 OK\r\nX: y\r\n\r\n{"result":1}'),
      ),
    ).toEqual({ status: 200, body: '{"result":1}' });
    expect(extractJsonBody(Buffer.from('{"result":1,"data":"5"}'))).toEqual({
      status: null,
      body: '{"result":1,"data":"5"}',
    });
    expect(extractJsonBody(Buffer.from('garbage')).body).toBe('');
  });

  it('holat satrisiz xom JSON qaytaradigan kameradan ham javob oladi', async () => {
    // Node'ning HTTP tahlilchisi bunda «Expected HTTP/» xatosini beradi.
    const raw = createTcpServer((socket) => {
      socket.once('data', () =>
        socket.write('{"result":1,"success":true,"data":"7"}'),
      );
    });
    await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve));
    const terminal = {
      host: '127.0.0.1',
      port: (raw.address() as AddressInfo).port,
    } as Terminal;
    try {
      await expect(new FaceAiService().getTotalCount(terminal)).resolves.toBe(
        7,
      );
    } finally {
      await new Promise((resolve) => raw.close(resolve));
    }
  });
});

describe('FaceAiService.ping (zaxira va ulanish xatosi)', () => {
  it('GET MAC javobi JSON bo‘lmasa, shaxslar soniga o‘tadi', async () => {
    const seen: string[] = [];
    const raw = createTcpServer((socket) => {
      socket.once('data', (data: Buffer) => {
        const line = data.toString().split('\r\n')[0];
        seen.push(line);
        if (line.startsWith('POST /person/totalCount')) {
          socket.end('{"data":"5","result":1,"success":true}');
        } else {
          socket.end('<html>web interfeys</html>');
        }
      });
    });
    await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve));
    const terminal = {
      host: '127.0.0.1',
      port: (raw.address() as AddressInfo).port,
    } as Terminal;
    try {
      await expect(new FaceAiService().ping(terminal)).resolves.toEqual({
        via: 'count',
        mac: null,
        personsOnCamera: 5,
      });
      expect(seen[0]).toMatch(/^GET \/device\/info\/mac/);
      expect(seen[1]).toMatch(/^POST \/person\/totalCount/);
    } finally {
      await new Promise((resolve) => raw.close(resolve));
    }
  });

  it('kameraga ulanib bo‘lmasa, zaxira so‘rov yuborilmaydi', async () => {
    // Bo‘sh port: vaqtincha ochib, yopamiz.
    const probe = createTcpServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((resolve) => probe.close(resolve));

    const started = Date.now();
    const error = await new FaceAiService()
      .ping({ host: '127.0.0.1', port })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FaceAiConnectError);
    expect((error as Error).message).toContain('ECONNREFUSED');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('normalizeMac: turli yozuvlarni bir xil ko‘rinishga keltiradi', () => {
    expect(normalizeMac('00-1F-AA-02-BB-26')).toBe('00:1f:aa:02:bb:26');
    expect(normalizeMac(' 00:1f:aa:02:bb:26 ')).toBe('00:1f:aa:02:bb:26');
    expect(normalizeMac('')).toBeNull();
    expect(normalizeMac('00:1f')).toBeNull();
    expect(normalizeMac(12)).toBeNull();
  });
});

describe('JSON tahlili (kamera dasturlari farqlari)', () => {
  it('birinchi to‘liq obyektni oladi, satr ichidagi qavslarni hisoblamaydi', () => {
    expect(firstJsonObject('5\r\n{"msg":"a } b","result":1}\r\n0')).toBe(
      '{"msg":"a } b","result":1}',
    );
    expect(firstJsonObject('{"a":1}{"b":2}')).toBe('{"a":1}');
    expect(firstJsonObject('{"a":')).toBe('');
  });

  it('qat‘iy bo‘lmagan JSONni tuzatib o‘qiydi', () => {
    expect(parseLenientJson('{"result":1}')).toEqual({ result: 1 });
    expect(parseLenientJson('{result:1,success:true,}')).toEqual({
      result: 1,
      success: true,
    });
    expect(parseLenientJson("{'result':1}")).toEqual({ result: 1 });
    expect(parseLenientJson('{"msg":"a\nb","result":1}')).toEqual({
      msg: 'a b',
      result: 1,
    });
    expect(() => parseLenientJson('{bu json emas')).toThrow();
  });
});

describe('FaceAiService: kameradagi shaxslarni boshqarish', () => {
  const service = new FaceAiService();
  let camera: FakeCamera | undefined;

  afterEach(async () => {
    await camera?.close();
    camera = undefined;
  });

  const people = (count: number): FakePerson[] =>
    Array.from({ length: count }, (_, i) => ({
      faceId: `P${10_000_000_000_000 + i}`,
      username: `Ism ${i}`,
    }));

  it('pnflFromCameraFaceId: tizim formatini taniydi', () => {
    expect(pnflFromCameraFaceId('P12345678901234')).toBe('12345678901234');
    expect(pnflFromCameraFaceId('12345678901234')).toBe('12345678901234');
    expect(pnflFromCameraFaceId('p12345678901234')).toBe('12345678901234');
    expect(pnflFromCameraFaceId('21')).toBeNull();
    expect(pnflFromCameraFaceId('P1234')).toBeNull();
    expect(pnflFromCameraFaceId('PX2345678901234')).toBeNull();
    expect(pnflFromCameraFaceId('3EEA8F02F3052F1AA1608AFB161C8D13')).toBeNull();
  });

  it('listPersons: 120 ta shaxsni 50 talab sahifalarda o‘qiydi', async () => {
    camera = await startFakeCamera(people(120));
    const list = await service.listPersons(camera.terminal);

    expect(list.total).toBe(120);
    expect(list.complete).toBe(true);
    expect(new Set(list.persons.map((p) => p.faceId)).size).toBe(120);
    expect(list.persons[0]).toEqual({
      faceId: 'P10000000000000',
      name: 'Ism 0',
    });
    const pages = camera.calls.filter((c) => c.path === '/person/query/part');
    expect(pages.map((c) => c.form.index)).toEqual(['0', '1', '2']);
    expect(pages.every((c) => c.form.count === '50')).toBe(true);
  });

  it('listPersons: index siljish bo‘lgan proshivkada ham hammasini o‘qiydi', async () => {
    camera = await startFakeCamera(people(120), { offsetMode: true });
    const list = await service.listPersons(camera.terminal);

    expect(list.complete).toBe(true);
    expect(new Set(list.persons.map((p) => p.faceId)).size).toBe(120);
    // Siljish aniqlangach so‘rovlar soni 120 tadan (har safar +1) ancha kam bo‘ladi.
    expect(
      camera.calls.filter((c) => c.path === '/person/query/part').length,
    ).toBeLessThanOrEqual(5);
  });

  it('listPersons: bo‘sh va bitta sahifalik kamera', async () => {
    camera = await startFakeCamera([]);
    await expect(service.listPersons(camera.terminal)).resolves.toEqual({
      total: 0,
      persons: [],
      complete: true,
    });
    await camera.close();

    camera = await startFakeCamera(people(7));
    const list = await service.listPersons(camera.terminal);
    expect(list.persons).toHaveLength(7);
    expect(
      camera.calls.filter((c) => c.path === '/person/query/part'),
    ).toHaveLength(1);
  });

  const records = (count: number, day = '2026-12-05'): FakeRecord[] =>
    Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      faceId: `P${10_000_000_000_000 + (i % 40)}`,
      // 07:00:00 dan boshlab har 5 soniyada bitta yozuv.
      datetime: `${day} ${String(7 + Math.floor((i * 5) / 3600)).padStart(2, '0')}:${String(Math.floor(((i * 5) % 3600) / 60)).padStart(2, '0')}:${String((i * 5) % 60).padStart(2, '0')}`,
    }));
  const WINDOW = { start: '2026-12-05 00:00:00', end: '2026-12-05 23:59:59' };

  it('listRecords: 250 ta yozuvni 100 talik sahifalarda o‘qiydi va faqat oralig‘dagilarni oladi', async () => {
    camera = await startFakeCamera([], {
      records: [...records(250), ...records(30, '2026-12-04')],
    });
    const list = await service.listRecords(camera.terminal, WINDOW);

    expect(list.total).toBe(250);
    expect(list.complete).toBe(true);
    expect(new Set(list.records.map((r) => r.id)).size).toBe(250);
    expect(list.records[0]).toEqual({
      id: '1',
      faceId: 'P10000000000000',
      datetime: '2026-12-05 07:00:00',
      recgType: 1,
      name: 'Test',
    });
    const pages = camera.calls.filter(
      (c) => c.path === '/person/record/query/time',
    );
    expect(pages.map((c) => c.form.page_index)).toEqual(['0', '1', '2']);
    expect(pages[0].form).toMatchObject({
      start_time: WINDOW.start,
      end_time: WINDOW.end,
      page_size: '100',
      upload: '0',
    });
    // Bo‘sh joy `+` emas, `%20`: kamera dekoderi `+` ni tushunmasligi mumkin.
    expect(pages[0].raw).toContain('start_time=2026-12-05%2000%3A00%3A00');
    expect(pages[0].raw).not.toContain('+');
    // Rasm so‘ralmaydi: u kamerada «yuklandi» belgisini o‘zgartiradi.
    expect(
      camera.calls.some((c) => c.path === '/person/record/query/picture'),
    ).toBe(false);
  });

  it('listRecords: page_index siljish bo‘lgan proshivkada ham hammasini o‘qiydi', async () => {
    camera = await startFakeCamera([], {
      records: records(250),
      offsetMode: true,
    });
    const list = await service.listRecords(camera.terminal, WINDOW);

    expect(list.complete).toBe(true);
    expect(list.records).toHaveLength(250);
    expect(
      camera.calls.filter((c) => c.path === '/person/record/query/time').length,
    ).toBeLessThanOrEqual(5);
  });

  it('listRecords: result jami emas, muvaffaqiyat kodi (1) bo‘lsa ham birinchi sahifada to‘xtamaydi', async () => {
    camera = await startFakeCamera([], {
      records: records(250),
      recordsResultIsOne: true,
    });
    const list = await service.listRecords(camera.terminal, WINDOW);

    expect(list.records).toHaveLength(250);
    expect(list.complete).toBe(true);
  });

  it('listRecords: bo‘sh oraliq va bitta sahifalik natija', async () => {
    camera = await startFakeCamera([], { records: records(5) });
    await expect(
      service.listRecords(camera.terminal, {
        start: '2026-12-01 00:00:00',
        end: '2026-12-01 23:59:59',
      }),
    ).resolves.toEqual({ total: 0, records: [], complete: true });

    const list = await service.listRecords(camera.terminal, WINDOW);
    expect(list.records).toHaveLength(5);
    expect(
      camera.calls.filter((c) => c.path === '/person/record/query/time'),
    ).toHaveLength(2);
  });

  it('listRecords: maxRecords ga yetganda to‘xtaydi va to‘liq emasligini bildiradi', async () => {
    camera = await startFakeCamera([], { records: records(450) });
    const list = await service.listRecords(camera.terminal, WINDOW, {
      maxRecords: 150,
    });

    expect(list.records).toHaveLength(200);
    expect(list.total).toBe(450);
    expect(list.complete).toBe(false);
  });

  it('listRecords: kamera rad etsa, uning xabari bilan xato beradi', async () => {
    camera = await startFakeCamera([], { rejectRecords: true });
    await expect(service.listRecords(camera.terminal, WINDOW)).rejects.toThrow(
      'no access',
    );
  });

  it('deleteByFaceIds: 120 ta ID ni 50 talik paketlarda o‘chiradi', async () => {
    const all = people(130);
    camera = await startFakeCamera(all);
    const targets = all.slice(0, 120).map((p) => p.faceId);

    const outcome = await service.deleteByFaceIds(camera.terminal, targets);

    expect(outcome).toEqual({ deleted: 120, failed: [] });
    expect([...camera.persons.keys()]).toEqual(
      all.slice(120).map((p) => p.faceId),
    );
    const parts = camera.calls.filter((c) => c.path === '/person/delete/part');
    expect(
      parts.map((c) => (JSON.parse(c.form.faceIdList) as unknown[]).length),
    ).toEqual([50, 50, 20]);
    expect((JSON.parse(parts[0].form.faceIdList) as unknown[])[0]).toEqual({
      faceId: 'P10000000000000',
    });
  });

  it('deleteByFaceIds: kamera delete/part ni rad etsa, bittalab o‘chiradi', async () => {
    const all = people(5);
    camera = await startFakeCamera(all, { rejectPartDelete: true });

    const outcome = await service.deleteByFaceIds(
      camera.terminal,
      all.slice(0, 3).map((p) => p.faceId),
    );

    expect(outcome).toEqual({ deleted: 3, failed: [] });
    expect(camera.persons.size).toBe(2);
    expect(
      camera.calls.filter((c) => c.path === '/person/delete'),
    ).toHaveLength(3);
  });

  it('deleteByFaceIds: ulanib bo‘lmasa to‘xtaydi va shu vaqtgacha natijani saqlaydi', async () => {
    camera = await startFakeCamera(people(3));
    const dead = { ...camera.terminal };
    await camera.close();
    camera = undefined;

    const outcome = { deleted: 0, failed: [] };
    await expect(
      service.deleteByFaceIds(dead, ['P10000000000000'], { outcome }),
    ).rejects.toBeInstanceOf(FaceAiConnectError);
    expect(outcome).toEqual({ deleted: 0, failed: [] });
  });

  it('deleteByFaceIds: beforeChunk xato tashlasa, keyingi paket yuborilmaydi', async () => {
    camera = await startFakeCamera(people(120));
    const targets = people(120).map((p) => p.faceId);
    let calls = 0;

    await expect(
      service.deleteByFaceIds(camera.terminal, targets, {
        beforeChunk: () => {
          if (++calls === 2) return Promise.reject(new Error('LOCK_LOST'));
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow('LOCK_LOST');
    // Faqat birinchi paket (50 ta) o‘chgan.
    expect(camera.persons.size).toBe(70);
  });

  it('deleteAll va deletePerson (PNFL → P+PNFL)', async () => {
    camera = await startFakeCamera([
      { faceId: 'P12345678901234', username: 'A' },
      { faceId: 'P99999999999999', username: 'B' },
    ]);

    await service.deletePerson(camera.terminal, '12345678901234');
    expect([...camera.persons.keys()]).toEqual(['P99999999999999']);
    expect(
      camera.calls.find((c) => c.path === '/person/delete')?.form.faceId,
    ).toBe('P12345678901234');

    await service.deleteAll(camera.terminal);
    expect(camera.persons.size).toBe(0);
    await expect(service.getTotalCount(camera.terminal)).resolves.toBe(0);
  });
});
