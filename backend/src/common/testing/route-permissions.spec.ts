/**
 * Marshrut ruxsatlari: har bir endpoint qaysi rollarga ochiqligi.
 *
 * Bu test eng muhim xavfsizlik to‘sig‘i: yangi endpoint qo‘shilganda yoki rollar o‘zgartirilganda
 * `route-permissions.snapshot.json` bilan solishtiriladi. Farq chiqsa — ruxsatlar ongli ravishda
 * o‘zgartirilganini tasdiqlash uchun `UPDATE_PERMISSIONS=1 yarn test route-permissions` bilan
 * fayl yangilanadi va o‘zgarish kod ko‘rigida ko‘rinadi.
 */
import 'reflect-metadata';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';

import { PUBLIC_KEY } from '../../modules/auth/decorators/public.decorator';
import { ROLES_KEY } from '../../modules/auth/decorators/roles.decorator';
import { UserRole } from '../../modules/users/enums/user-role.enum';

// Jest CommonJS rejimida ESM-only paketlarni yuklay olmaydi; ruxsatlar uchun ular kerak emas.
jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: {} }));
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  Interval: () => () => undefined,
  Timeout: () => () => undefined,
  CronExpression: {},
  ScheduleModule: {},
  SchedulerRegistry: class {},
}));
jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  InjectQueue: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  BullModule: {},
}));

const MODULES_DIR = resolve(__dirname, '..', '..');
const SNAPSHOT = resolve(__dirname, 'route-permissions.snapshot.json');

function controllerFiles(dir: string): string[] {
  const result: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) result.push(...controllerFiles(full));
    else if (name.endsWith('.controller.ts')) result.push(full);
  }
  return result.sort();
}

function normalize(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

interface Route {
  route: string;
  access: string;
}

function collect(): Route[] {
  const routes: Route[] = [];
  for (const file of controllerFiles(MODULES_DIR)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const module = require(file) as Record<string, unknown>;
    for (const exported of Object.values(module)) {
      if (typeof exported !== 'function') continue;
      const controllerPath = Reflect.getMetadata(PATH_METADATA, exported) as
        string | string[] | undefined;
      if (controllerPath === undefined) continue;
      const base = Array.isArray(controllerPath)
        ? controllerPath[0]
        : controllerPath;
      const classRoles = Reflect.getMetadata(ROLES_KEY, exported) as
        UserRole[] | undefined;
      const classPublic = Reflect.getMetadata(PUBLIC_KEY, exported) as
        boolean | undefined;

      for (const name of Object.getOwnPropertyNames(exported.prototype)) {
        const handler = (exported.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (method === undefined) continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as
          string | string[];
        const sub = Array.isArray(path) ? path[0] : path;
        const roles =
          (Reflect.getMetadata(ROLES_KEY, handler) as UserRole[] | undefined) ??
          classRoles;
        const isPublic =
          (Reflect.getMetadata(PUBLIC_KEY, handler) as boolean | undefined) ??
          classPublic;

        routes.push({
          route: `${RequestMethod[method]} ${normalize(base, sub)}`,
          access: isPublic
            ? 'PUBLIC'
            : roles && roles.length > 0
              ? [...roles].sort().join(',')
              : 'DENY (rol ko‘rsatilmagan)',
        });
      }
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route));
}

describe('Marshrut ruxsatlari', () => {
  const routes = collect();
  const actual = Object.fromEntries(routes.map((r) => [r.route, r.access]));

  it('marshrutlar topildi', () => {
    expect(routes.length).toBeGreaterThan(200);
  });

  it('ruxsatlar saqlangan ro‘yxat bilan bir xil', () => {
    if (process.env.UPDATE_PERMISSIONS === '1') {
      writeFileSync(SNAPSHOT, JSON.stringify(actual, null, 2) + '\n');
    }
    const expected = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Record<
      string,
      string
    >;
    const added = Object.keys(actual).filter((key) => !(key in expected));
    const removed = Object.keys(expected).filter((key) => !(key in actual));
    const changed = Object.keys(actual).filter(
      (key) => key in expected && expected[key] !== actual[key],
    );
    const lines = [
      ...added.map((key) => `+ ${key}  → ${actual[key]}`),
      ...removed.map((key) => `- ${key}  (o‘chirilgan)`),
      ...changed.map(
        (key) =>
          `~ ${key}\n    avval: ${expected[key]}\n    endi:  ${actual[key]}`,
      ),
    ];
    if (lines.length > 0) {
      throw new Error(
        `Marshrut ruxsatlari o‘zgargan. Bu ongli bo‘lsa, UPDATE_PERMISSIONS=1 bilan yangilang:\n${lines.join('\n')}`,
      );
    }
  });

  it('har bir marshrut ochiq (PUBLIC) yoki rollari aniq ko‘rsatilgan', () => {
    const denied = routes.filter((r) => r.access.startsWith('DENY'));
    // `GET /` — standart Nest «salom» sahifasi: rolsiz, ya’ni har doim rad etiladi.
    expect(denied.map((r) => r.route)).toEqual(['GET /']);
  });

  it('ochiq (PUBLIC) marshrutlar faqat ruxsat etilgan ro‘yxatda', () => {
    const publicRoutes = routes
      .filter((r) => r.access === 'PUBLIC')
      .map((r) => r.route);
    // Yangi ochiq endpoint qo‘shilsa, shu ro‘yxatga ongli ravishda qo‘shiladi.
    const allowed = new Set([
      'POST /auth/login',
      'POST /auth/refresh',
      'POST /auth/logout',
      'POST /auth/telegram',
      'POST /auth/telegram/link',
      'POST /telegram/webhook',
      'POST /billing/click/prepare', // Click SHOP API: MD5 imzo bilan
      'POST /billing/click/complete',
      'GET /health',
    ]);
    const unexpected = publicRoutes.filter(
      (route) =>
        !allowed.has(route) &&
        !route.includes(' /parent/') && // Telegram Mini App: initData imzosi bilan
        !route.includes(' /terminal-push') && // terminal HTTP Push (imzo/kalit bilan)
        !route.includes(' /hikvision'),
    );
    expect(unexpected).toEqual([]);
  });

  it('tizim darajasidagi marshrutlar faqat bosh administratorga', () => {
    const superOnly = [
      '/system-settings',
      '/audit',
      '/parent-notify',
      '/system-monitor',
      '/event-compaction',
      '/event-backfill',
    ];
    const leaks = routes.filter(
      (r) =>
        superOnly.some((prefix) => r.route.split(' ')[1].startsWith(prefix)) &&
        r.access !== 'SUPER_ADMIN',
    );
    expect(leaks).toEqual([]);
  });

  it('ommaviy amallar, sessiyalarni boshqarish va parolni tiklash faqat bosh administratorga', () => {
    const must = [
      'POST /users/bulk',
      'GET /users/:id/sessions',
      'DELETE /users/:id/sessions',
      'DELETE /users/:id/sessions/:sessionId',
      'POST /users/:id/reset-password',
      'PATCH /users/:id',
      'DELETE /users/:id',
    ];
    for (const route of must) expect(actual[route]).toBe('SUPER_ADMIN');
  });

  it('o‘quvchi, o‘qituvchi va oddiy foydalanuvchi boshqaruv marshrutlariga kira olmaydi', () => {
    const blocked = [UserRole.STUDENT, UserRole.TEACHER, UserRole.USER];
    const adminPrefixes = [
      '/users',
      '/system-settings',
      '/audit',
      '/parent-notify',
      '/export-jobs',
      '/terminals',
      '/dashboard',
    ];
    const leaks: string[] = [];
    for (const r of routes) {
      const path = r.route.split(' ')[1];
      if (!adminPrefixes.some((prefix) => path.startsWith(prefix))) continue;
      if (r.access === 'PUBLIC') continue;
      // Profil rasmi: hamma o‘z rasmini boshqaradi; boshqalarniki — xizmat ichida
      // (UserPhotosService.authorize) rol darajasi va hudud bo‘yicha tekshiriladi.
      if (path === '/users/:id/photo') continue;
      const roles = r.access.split(',');
      // /users/stats, /users/export va ro‘yxat o‘z doirasida kerak bo‘lgan joylar istisno qilinmaydi: ular ham faqat adminlarga.
      for (const role of blocked)
        if (roles.includes(role)) leaks.push(`${r.route} → ${role}`);
    }
    expect(leaks).toEqual([]);
  });

  it('Telegram ulash va faol qurilmalar marshrutlari hamma rolga ochiq (faqat o‘z hisobi)', () => {
    for (const route of [
      'GET /telegram-link',
      'POST /telegram-link/code',
      'DELETE /telegram-link',
      'GET /me/sessions',
      'DELETE /me/sessions',
      'DELETE /me/sessions/:sessionId',
    ]) {
      expect(actual[route]).toBeDefined();
      expect(actual[route].split(',').sort()).toEqual(
        Object.values(UserRole).sort(),
      );
    }
  });
});
