import { BadGatewayException, ForbiddenException } from '@nestjs/common';

import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { UserRole } from '../users/enums/user-role.enum';
import { TerminalBrand } from './enums/terminal-brand.enum';
import type {
  FaceAiBulkClockItem,
  FaceAiClockReading,
  FaceAiClockSyncResult,
  FaceAiClockService,
} from './faceai-clock.service';
import type { HikvisionService } from './hikvision.service';
import type { TerminalCryptoService } from './terminal-crypto.service';
import type { Terminal } from './terminal.entity';
import { TerminalsService } from './terminals.service';

const reading = (driftSeconds: number): FaceAiClockReading => ({
  terminalId: 5,
  terminalName: 'Kamera 5',
  cameraTime: '2026-12-06T10:00:00.000Z',
  serverTime: '2026-12-06T09:59:50.000Z',
  roundTripMs: 40,
  driftSeconds,
  status: 'CRITICAL',
  offsetLikeMinutes: null,
  eventsRejected: false,
  raw: '1780000000',
  unit: 'seconds',
});

const superAdmin = {
  role: UserRole.SUPER_ADMIN,
  regionId: null,
  districtId: null,
  schoolId: null,
} as unknown as AuthenticatedUser;

describe('TerminalsService: vaqt (Hikvision va FaceAI)', () => {
  const hikvisionTerminal = {
    id: 1,
    name: 'Hikvision 1',
    brand: TerminalBrand.HIKVISION,
    isActive: true,
    schoolId: 10,
    passwordEncrypted: 'enc',
    school: { districtId: 20, district: { regionId: 30 } },
  } as unknown as Terminal;
  const faceAiTerminal = {
    id: 5,
    name: 'Kamera 5',
    brand: TerminalBrand.FACEAI,
    isActive: true,
    schoolId: 11,
    host: '10.10.13.221',
    port: 8200,
    passwordEncrypted: '',
    school: { districtId: 20, district: { regionId: 30 } },
  } as unknown as Terminal;

  const hikvision = {
    getDeviceTime: jest.fn(),
    syncDeviceTime: jest.fn(),
  };
  const crypto = { decrypt: jest.fn() };
  const faceAiClock = {
    readTerminal: jest.fn(),
    syncTerminal: jest.fn(),
    syncMany: jest.fn(),
  };
  const repository = {
    createQueryBuilder: jest.fn(),
    find: jest.fn(),
  };

  const build = () =>
    new TerminalsService(
      repository as never,
      {} as never,
      {} as never,
      crypto as unknown as TerminalCryptoService,
      hikvision as unknown as HikvisionService,
      {} as never,
      faceAiClock as unknown as FaceAiClockService,
    );

  /** `createQueryBuilder(...).addSelect().innerJoinAndSelect().where().getOne()` zanjiri. */
  const queryReturns = (terminal: Terminal | null) => {
    const chain: Record<string, jest.Mock> = {};
    for (const name of ['addSelect', 'innerJoinAndSelect', 'where']) {
      chain[name] = jest.fn(() => chain);
    }
    chain.getOne = jest.fn(() => Promise.resolve(terminal));
    repository.createQueryBuilder.mockReturnValue(chain);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    crypto.decrypt.mockReturnValue('secret');
  });

  describe('getTerminalTime', () => {
    it('Hikvision: avvalgidek ISAPI orqali o‘qiydi, FaceAI ga murojaat qilmaydi', async () => {
      queryReturns(hikvisionTerminal);
      hikvision.getDeviceTime.mockResolvedValue({
        terminalId: 1,
        timeMode: 'manual',
        timeDifferenceSeconds: 2,
        timeStatus: 'SYNCED',
      });

      const result = await build().getTerminalTime(1, superAdmin);

      expect(crypto.decrypt).toHaveBeenCalledWith('enc');
      expect(hikvision.getDeviceTime).toHaveBeenCalledWith(
        hikvisionTerminal,
        'secret',
      );
      expect(faceAiClock.readTerminal).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        timeMode: 'manual',
        terminalName: 'Hikvision 1',
        schoolId: 10,
      });
    });

    it('FaceAI: parolni ochmaydi, ISAPI ga bormaydi, mos shaklda qaytaradi', async () => {
      queryReturns(faceAiTerminal);
      faceAiClock.readTerminal.mockResolvedValue(reading(-12));

      const result = await build().getTerminalTime(5, superAdmin);

      expect(crypto.decrypt).not.toHaveBeenCalled();
      expect(hikvision.getDeviceTime).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        terminalId: 5,
        timeMode: 'faceai',
        deviceTime: '2026-12-06T10:00:00.000Z',
        serverTime: '2026-12-06T09:59:50.000Z',
        networkRoundTripMs: 40,
        timeDifferenceSeconds: -12,
        timeStatus: 'CRITICAL',
        terminalName: 'Kamera 5',
        schoolId: 11,
      });
    });

    it('FaceAI: kamera o‘chiq bo‘lsa, xabari bilan 502 (500 emas)', async () => {
      queryReturns(faceAiTerminal);
      faceAiClock.readTerminal.mockRejectedValue(
        new Error(
          'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:8200',
        ),
      );
      const error: unknown = await build()
        .getTerminalTime(5, superAdmin)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toContain('ECONNREFUSED');
    });

    it('FaceAI: boshqa maktab administratoriga ruxsat yo‘q (kameraga murojaat qilinmaydi)', async () => {
      queryReturns(faceAiTerminal);
      const other = {
        role: UserRole.SCHOOL_ADMIN,
        schoolId: 99,
      } as unknown as AuthenticatedUser;
      await expect(build().getTerminalTime(5, other)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(faceAiClock.readTerminal).not.toHaveBeenCalled();
    });
  });

  describe('syncTerminalTime', () => {
    it('Hikvision: avvalgi javob shakli o‘zgarmagan', async () => {
      queryReturns(hikvisionTerminal);
      hikvision.syncDeviceTime.mockResolvedValue({
        terminalId: 1,
        commandAccepted: true,
        verified: true,
        before: { localTime: 'a', timeDifferenceSeconds: 40 },
        after: {
          localTime: 'b',
          timeDifferenceSeconds: 0,
          timeStatus: 'SYNCED',
        },
      });

      const result = await build().syncTerminalTime(1, superAdmin);

      expect(faceAiClock.syncTerminal).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        verified: true,
        message: 'Terminal vaqti server bilan moslashtirildi',
      });
    });

    it('FaceAI: kamera sinxronlanadi va natija umumiy shaklga o‘giriladi', async () => {
      queryReturns(faceAiTerminal);
      const sync: FaceAiClockSyncResult = {
        terminalId: 5,
        outcome: 'synced',
        before: reading(40),
        after: { ...reading(0), status: 'SYNCED' },
        message: 'Kamera soati server bilan moslashtirildi',
      };
      faceAiClock.syncTerminal.mockResolvedValue(sync);

      const result = await build().syncTerminalTime(5, superAdmin);

      expect(crypto.decrypt).not.toHaveBeenCalled();
      expect(hikvision.syncDeviceTime).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        verified: true,
        commandAccepted: true,
        before: { timeDifferenceSeconds: 40 },
        after: { timeDifferenceSeconds: 0, timeStatus: 'SYNCED' },
        message: 'Kamera soati server bilan moslashtirildi',
      });
    });

    it('FaceAI: tasdiqlanmagan yozuv muvaffaqiyat deb ko‘rsatilmaydi', async () => {
      queryReturns(faceAiTerminal);
      faceAiClock.syncTerminal.mockResolvedValue({
        terminalId: 5,
        outcome: 'unverified',
        before: reading(40),
        after: null,
        message: 'tasdiqlanmadi',
      } satisfies FaceAiClockSyncResult);

      const result = await build().syncTerminalTime(5, superAdmin);

      expect(result).toMatchObject({
        success: false,
        verified: false,
        after: null,
        message: 'tasdiqlanmadi',
      });
    });

    it('FaceAI: soat allaqachon aniq bo‘lsa, buyruq yuborilmagan deb ko‘rsatiladi', async () => {
      queryReturns(faceAiTerminal);
      faceAiClock.syncTerminal.mockResolvedValue({
        terminalId: 5,
        outcome: 'in_sync',
        before: reading(1),
        after: reading(1),
        message: 'Soat aniq',
      } satisfies FaceAiClockSyncResult);

      const result = await build().syncTerminalTime(5, superAdmin);
      expect(result).toMatchObject({
        success: true,
        commandAccepted: false,
        verified: true,
      });
    });

    it('FaceAI: kamera o‘chiq bo‘lsa, xabari bilan 502 (500 emas)', async () => {
      queryReturns(faceAiTerminal);
      faceAiClock.syncTerminal.mockRejectedValue(
        new Error(
          'Kameraga ulanib bo‘lmadi: connect ECONNREFUSED 10.10.13.221:8200',
        ),
      );
      const error: unknown = await build()
        .syncTerminalTime(5, superAdmin)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as Error).message).toContain('ECONNREFUSED');
    });

    it('faqat SUPER_ADMIN sinxronlay oladi', async () => {
      await expect(
        build().syncTerminalTime(5, {
          role: UserRole.SCHOOL_ADMIN,
        } as unknown as AuthenticatedUser),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('syncAllTerminalTimes', () => {
    it('Hikvision va FaceAI natijalari bitta ro‘yxatda, id bo‘yicha tartiblangan', async () => {
      repository.find.mockImplementation(
        (options: { where: { brand: TerminalBrand } }) =>
          Promise.resolve(
            options.where.brand === TerminalBrand.FACEAI
              ? [faceAiTerminal]
              : [
                  { id: 1, name: 'Hikvision 1' },
                  { id: 9, name: 'Hikvision 9' },
                ],
          ),
      );
      queryReturns(hikvisionTerminal);
      hikvision.syncDeviceTime.mockResolvedValue({
        terminalId: 1,
        commandAccepted: true,
        verified: true,
        before: { localTime: 'a', timeDifferenceSeconds: 40 },
        after: {
          localTime: 'b',
          timeDifferenceSeconds: 0,
          timeStatus: 'SYNCED',
        },
      });
      const faceAiItems: FaceAiBulkClockItem[] = [
        {
          id: 5,
          name: 'Kamera 5',
          ok: false,
          message: 'Farq katta',
          beforeSeconds: 7200,
        },
      ];
      faceAiClock.syncMany.mockResolvedValue(faceAiItems);

      const result = await build().syncAllTerminalTimes(superAdmin);

      expect(faceAiClock.syncMany).toHaveBeenCalledWith([faceAiTerminal]);
      expect(result.total).toBe(3);
      expect(result.ok).toBe(2);
      expect(result.failed).toBe(1);
      expect(result.items.map((item) => item.id)).toEqual([1, 5, 9]);
      expect(result.items[1]).toMatchObject({
        name: 'Kamera 5',
        ok: false,
        beforeSeconds: 7200,
      });
      // Hikvision terminallari avvalgidek: har biri alohida sinxronlanadi.
      expect(hikvision.syncDeviceTime).toHaveBeenCalledTimes(2);
    });

    it('FaceAI kameralari bo‘lmasa ham Hikvision avvalgidek ishlaydi', async () => {
      repository.find.mockImplementation(
        (options: { where: { brand: TerminalBrand } }) =>
          Promise.resolve(
            options.where.brand === TerminalBrand.FACEAI
              ? []
              : [{ id: 1, name: 'Hikvision 1' }],
          ),
      );
      queryReturns(hikvisionTerminal);
      hikvision.syncDeviceTime.mockResolvedValue({
        terminalId: 1,
        commandAccepted: true,
        verified: false,
        before: { localTime: 'a', timeDifferenceSeconds: 400 },
        after: {
          localTime: 'b',
          timeDifferenceSeconds: 300,
          timeStatus: 'CRITICAL',
        },
      });
      faceAiClock.syncMany.mockResolvedValue([]);

      const result = await build().syncAllTerminalTimes(superAdmin);

      expect(result).toMatchObject({ total: 1, ok: 0, failed: 1 });
      expect(result.items[0]).toMatchObject({
        id: 1,
        ok: false,
        beforeSeconds: 400,
      });
    });
  });
});
