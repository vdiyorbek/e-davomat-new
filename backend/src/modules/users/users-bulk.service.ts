import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { isInvalidPhoneInput } from './user-phone';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { DataSource } from 'typeorm';

import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { GetUsersQueryDto } from './dto/get-users-query.dto';
import { UserRole } from './enums/user-role.enum';
import { UsersService, generatePassword } from './users.service';

export type BulkAction = 'block' | 'activate' | 'reset-password';

const MAX_BULK = 200;
const MAX_IMPORT_ROWS = 300;
const MAX_EXPORT_ROWS = 50_000;
const EXPORT_BATCH = 500;
const IMPORT_CONCURRENCY = 4;

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Bosh administrator',
  REGION_ADMIN: 'Viloyat administratori',
  DISTRICT_ADMIN: 'Tuman administratori',
  SCHOOL_ADMIN: 'Maktab administratori',
  MAHALLA_INSPECTOR: 'Uchastkavoy',
  TEACHER: 'O‘qituvchi',
  STUDENT: 'O‘quvchi',
  USER: 'Foydalanuvchi',
};

// Excel kataklarida formulaga aylanib ketmasligi uchun.
function safeText(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

function messageOf(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'string') return body;
    const message = (body as { message?: string | string[] }).message;
    return Array.isArray(message) ? message.join(', ') : (message ?? 'Xato');
  }
  return error instanceof Error ? error.message : 'Noma’lum xatolik';
}

function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value && value.result !== undefined)
      return cellText(value.result);
    return '';
  }
  return String(value).trim();
}

export interface ImportRowResult {
  row: number;
  login: string;
  fullName: string;
  password?: string;
  error?: string;
}

/** Foydalanuvchilar uchun ommaviy amallar, Excel eksporti va importi. */
@Injectable()
export class UsersBulkService {
  constructor(
    private readonly users: UsersService,
    private readonly dataSource: DataSource,
  ) {}

  /** Tanlangan foydalanuvchilarni bloklash / faollashtirish / parolini tiklash (faqat bosh admin). */
  async bulk(action: BulkAction, ids: number[], actor: AuthenticatedUser) {
    if (actor.role !== UserRole.SUPER_ADMIN)
      throw new ForbiddenException('Ommaviy amalga ruxsat yo‘q');
    const unique = [...new Set(ids)];
    if (unique.length === 0 || unique.length > MAX_BULK)
      throw new BadRequestException(
        `Bir vaqtda 1 dan ${MAX_BULK} tagacha foydalanuvchi tanlash mumkin`,
      );

    const rows = await this.dataSource.query<
      {
        id: number;
        login: string;
        firstName: string | null;
        lastName: string | null;
        middleName: string | null;
      }[]
    >(
      `SELECT id, login, firstName, lastName, middleName FROM users WHERE id IN (${unique.map(() => '?').join(',')})`,
      unique,
    );
    const byId = new Map(rows.map((row) => [Number(row.id), row]));

    const results: {
      id: number;
      login: string;
      fullName: string;
      ok: boolean;
      error?: string;
      password?: string;
    }[] = [];

    for (const id of unique) {
      const row = byId.get(id);
      const base = {
        id,
        login: row?.login ?? '',
        fullName: row
          ? [row.lastName, row.firstName, row.middleName]
              .filter(Boolean)
              .join(' ')
          : '',
      };
      if (!row) {
        results.push({ ...base, ok: false, error: 'Foydalanuvchi topilmadi' });
        continue;
      }
      try {
        if (action === 'reset-password') {
          const { password } = await this.users.resetPassword(id, actor);
          results.push({ ...base, ok: true, password });
        } else {
          await this.users.update(
            id,
            { isActive: action === 'activate' },
            actor,
          );
          results.push({ ...base, ok: true });
        }
      } catch (error: unknown) {
        results.push({ ...base, ok: false, error: messageOf(error) });
      }
    }

    return {
      action,
      total: results.length,
      succeeded: results.filter((item) => item.ok).length,
      results,
    };
  }

  /** Joriy filtr bo‘yicha foydalanuvchilar ro‘yxatini Excelga yuklaydi. */
  async exportExcel(
    filters: GetUsersQueryDto,
    actor: AuthenticatedUser,
    response: Response,
  ): Promise<void> {
    const query = this.users.buildListQuery(filters, actor);
    const total = await query.getCount();
    if (total > MAX_EXPORT_ROWS)
      throw new BadRequestException(
        `Foydalanuvchilar juda ko‘p (${total}). Filtr qo‘ying.`,
      );

    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="foydalanuvchilar-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        stream: response,
        useStyles: true,
        useSharedStrings: false,
      });
      const sheet = workbook.addWorksheet('Foydalanuvchilar', {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      sheet.columns = [
        { header: '№', key: 'number', width: 7 },
        { header: 'F.I.Sh.', key: 'fullName', width: 38 },
        { header: 'Login', key: 'login', width: 22 },
        { header: 'Telefon', key: 'phone', width: 18 },
        { header: 'Rol', key: 'role', width: 24 },
        { header: 'Viloyat', key: 'region', width: 22 },
        { header: 'Tuman', key: 'district', width: 22 },
        { header: 'Maktab', key: 'school', width: 28 },
        { header: 'Holat', key: 'status', width: 14 },
        { header: 'Oxirgi kirish', key: 'lastLogin', width: 20 },
        { header: 'Kirish usuli', key: 'channel', width: 14 },
        { header: 'Telegram', key: 'telegram', width: 20 },
        { header: 'Parol almashtirilmagan', key: 'mustChange', width: 22 },
        { header: 'Yaratilgan', key: 'createdAt', width: 18 },
      ];
      const header = sheet.getRow(1);
      header.font = { bold: true };
      header.commit();

      const format = (value: Date | string | null) =>
        value
          ? new Intl.DateTimeFormat('uz-UZ', {
              timeZone: 'Asia/Tashkent',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23',
            }).format(new Date(value))
          : '';

      let number = 0;
      for (let offset = 0; offset < total; offset += EXPORT_BATCH) {
        if (response.destroyed) return;
        const batch = await this.users
          .buildListQuery(filters, actor)
          .orderBy('user.id', 'ASC')
          .skip(offset)
          .take(EXPORT_BATCH)
          .getMany();
        if (batch.length === 0) break;
        for (const item of await this.users.presentUsers(batch)) {
          sheet
            .addRow({
              number: ++number,
              fullName: safeText(item.fullName),
              login: safeText(item.login),
              phone: safeText(item.phoneNumber ?? ''),
              role: ROLE_LABELS[item.role] ?? item.role,
              region: safeText(item.region?.name ?? ''),
              district: safeText(item.district?.name ?? ''),
              school: safeText(item.school?.name ?? ''),
              status: item.isActive ? 'Faol' : 'Bloklangan',
              lastLogin: item.lastLoginAt
                ? format(item.lastLoginAt)
                : 'Hali kirmagan',
              channel: item.lastLoginAt
                ? item.lastLoginChannel === 'telegram'
                  ? 'Telegram'
                  : 'Parol'
                : '',
              telegram: item.telegram.linked
                ? item.telegram.username
                  ? `@${item.telegram.username}`
                  : 'Ulangan'
                : '',
              mustChange: item.mustChangePassword ? 'Ha' : '',
              createdAt: format(item.createdAt),
            })
            .commit();
        }
      }
      sheet.commit();
      await workbook.commit();
    } catch (error: unknown) {
      if (response.headersSent) {
        response.destroy(error instanceof Error ? error : undefined);
        return;
      }
      throw error;
    }
  }

  /** Import uchun bo‘sh shablon. */
  async template(response: Response): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Foydalanuvchilar');
    sheet.columns = [
      { header: 'Familiya', key: 'lastName', width: 24 },
      { header: 'Ism', key: 'firstName', width: 24 },
      { header: 'Otasining ismi', key: 'middleName', width: 24 },
      { header: 'Login', key: 'login', width: 24 },
      { header: 'Telefon (ixtiyoriy)', key: 'phone', width: 22 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.addRow({
      lastName: 'Karimov',
      firstName: 'Aziz',
      middleName: 'Bahodir o‘g‘li',
      login: 'aziz.karimov',
      phone: '+998 90 123 45 67',
    });
    sheet.addRow({
      lastName: 'Saidova',
      firstName: 'Malika',
      middleName: '',
      login: 'malika.saidova',
    });
    const notes = workbook.addWorksheet('Izoh');
    notes.getColumn(1).width = 100;
    [
      'Birinchi varaqda har bir qator — bitta foydalanuvchi. Namunadagi 2 ta qatorni o‘chirib, o‘zingiznikini yozing.',
      'Familiya va ism majburiy (kamida 2 harf). Otasining ismi ixtiyoriy.',
      'Telefon ixtiyoriy (masalan, +998 90 123 45 67). Telegram botda shu raqam orqali xodim avtomatik aniqlanadi; o‘quvchilar uchun odatda kerak emas.',
      'Login: 3–50 belgi, faqat kichik lotin harflari, raqamlar, nuqta va pastki chiziq (masalan, aziz.karimov). Bo‘sh bo‘lmasin va takrorlanmasin.',
      `Bir faylda ko‘pi bilan ${MAX_IMPORT_ROWS} ta qator.`,
      'Har bir foydalanuvchiga tasodifiy vaqtinchalik parol yaratiladi; ular birinchi kirishda parolni almashtiradi. Parollar faqat import tugaganda bir marta ko‘rsatiladi.',
      'Foydalanuvchilar sizning hududingizga/maktabingizga biriktiriladi. Rol va huquqlarni keyin «Tahrirlash» orqali o‘zgartirasiz.',
    ].forEach((text) => notes.addRow([text]));

    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="foydalanuvchilar-shablon.xlsx"',
    );
    response.setHeader('Cache-Control', 'private, no-store');
    await workbook.xlsx.write(response);
    response.end();
  }

  /** Excel fayldan foydalanuvchilarni qo‘shish. `dryRun` — faqat tekshiradi, hech narsa yaratmaydi. */
  async importExcel(buffer: Buffer, dryRun: boolean, actor: AuthenticatedUser) {
    if (actor.role === UserRole.USER)
      throw new ForbiddenException('Foydalanuvchi yaratishga ruxsat yo‘q');

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequestException(
        'Fayl o‘qilmadi. Shablondagi .xlsx faylni yuklang.',
      );
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Faylda varaq topilmadi');

    interface Parsed {
      row: number;
      lastName: string;
      firstName: string;
      middleName: string;
      login: string;
      phone: string;
    }
    const parsed: Parsed[] = [];
    sheet.eachRow((excelRow, rowNumber) => {
      if (rowNumber === 1) return;
      const item = {
        row: rowNumber,
        lastName: cellText(excelRow.getCell(1).value),
        firstName: cellText(excelRow.getCell(2).value),
        middleName: cellText(excelRow.getCell(3).value),
        login: cellText(excelRow.getCell(4).value).toLowerCase(),
        phone: cellText(excelRow.getCell(5).value),
      };
      if (item.lastName || item.firstName || item.middleName || item.login)
        parsed.push(item);
    });
    if (parsed.length === 0)
      throw new BadRequestException('Faylda foydalanuvchi qatorlari yo‘q');
    if (parsed.length > MAX_IMPORT_ROWS)
      throw new BadRequestException(
        `Bir faylda ko‘pi bilan ${MAX_IMPORT_ROWS} ta qator bo‘lishi mumkin`,
      );

    const existing = new Set(
      (
        await this.dataSource.query<{ login: string }[]>(
          `SELECT login FROM users WHERE login IN (${parsed.map(() => '?').join(',')})`,
          parsed.map((item) => item.login),
        )
      ).map((row) => row.login),
    );

    const errors: ImportRowResult[] = [];
    const valid: Parsed[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const fullName = [item.lastName, item.firstName, item.middleName]
        .filter(Boolean)
        .join(' ');
      const fail = (error: string) =>
        errors.push({ row: item.row, login: item.login, fullName, error });
      if (item.lastName.length < 2 || item.lastName.length > 100)
        fail('Familiya 2–100 belgi bo‘lishi kerak');
      else if (item.firstName.length < 2 || item.firstName.length > 100)
        fail('Ism 2–100 belgi bo‘lishi kerak');
      else if (item.middleName.length > 100)
        fail('Otasining ismi 100 belgidan oshmasin');
      else if (!/^[a-z0-9._]{3,50}$/.test(item.login))
        fail(
          'Login 3–50 belgi: kichik lotin harflari, raqam, nuqta yoki pastki chiziq',
        );
      else if (isInvalidPhoneInput(item.phone))
        fail('Telefon raqami noto‘g‘ri (kamida 9 ta raqam)');
      else if (seen.has(item.login)) fail('Login faylda takrorlangan');
      else if (existing.has(item.login)) fail('Ushbu login band');
      else {
        seen.add(item.login);
        valid.push(item);
      }
    }

    const created: ImportRowResult[] = [];
    if (!dryRun) {
      for (let i = 0; i < valid.length; i += IMPORT_CONCURRENCY) {
        await Promise.all(
          valid.slice(i, i + IMPORT_CONCURRENCY).map(async (item) => {
            const fullName = [item.lastName, item.firstName, item.middleName]
              .filter(Boolean)
              .join(' ');
            const password = generatePassword();
            try {
              await this.users.create(
                {
                  firstName: item.firstName,
                  lastName: item.lastName,
                  middleName: item.middleName || undefined,
                  login: item.login,
                  phoneNumber: item.phone || undefined,
                  password,
                },
                actor,
              );
              created.push({
                row: item.row,
                login: item.login,
                fullName,
                password,
              });
            } catch (error: unknown) {
              errors.push({
                row: item.row,
                login: item.login,
                fullName,
                error: messageOf(error),
              });
            }
          }),
        );
      }
      created.sort((a, b) => a.row - b.row);
    }
    errors.sort((a, b) => a.row - b.row);

    return {
      dryRun,
      total: parsed.length,
      valid: dryRun ? valid.length : created.length,
      created,
      errors,
    };
  }
}
