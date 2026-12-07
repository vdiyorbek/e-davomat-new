#!/usr/bin/env node
'use strict';

/**
 * Eski tizimdagi foydalanuvchilarni (Users: adminlar, xodimlar) yangi tizimga ko‘chirish.
 *
 * Ishlatish (backend papkasidan; `.env` shu yerdan o‘qiladi). Parolni buyruqqa yozmang — terminalda o‘zingiz kiriting.
 *   OLD_DB_USER=... OLD_DB_PASSWORD=... node scripts/import-legacy-users.cjs                  # QURUQ rejim: faqat hisobot
 *   OLD_DB_USER=... OLD_DB_PASSWORD=... node scripts/import-legacy-users.cjs --apply --confirm-backup
 *
 * Nima qiladi:
 *  • Eski `Users` ustunlarini o‘zi aniqlaydi (login, parol, ism, rol, viloyat/tuman/maktab, chatId, telefon, faollik).
 *    Noto‘g‘ri aniqlangan bo‘lsa: --col-login=ustun --col-role=ustun --col-fullname=ustun va h.k.
 *  • Eski rol → yangi rol: matn bo‘yicha taxmin qilinadi, natija hisobotda ko‘rsatiladi. Aniq belgilash:
 *      --role-map="admin=SCHOOL_ADMIN,director=SCHOOL_ADMIN,superadmin=SUPER_ADMIN"
 *    BOSH ADMIN faqat eski rol nomida «super» bo‘lsa yoki --role-map da aniq yozilsa beriladi.
 *    Rol topilmasa — o‘tkazib yuboriladi (--default-role=USER bilan oddiy foydalanuvchi qilib olish mumkin).
 *  • Viloyat/tuman/maktab eski ID → yangi ID: nomi bo‘yicha (import-legacy.cjs bilan bir xil usul).
 *  • Parol: eski parol ko‘chirilmaydi. Har biriga tasodifiy vaqtinchalik parol beriladi (birinchi kirishda almashtiriladi).
 *    Parollar FAQAT shu ishga tushirishda `import-reports/users-passwords-*.csv` ga (0600) yoziladi — xodimlarga yetkazib, faylni o‘chiring.
 *  • Telegram (chatId): foydalanuvchi bot orqali kabinetga kiradi (o‘chirish: --no-telegram).
 *  • O‘qituvchi/o‘quvchi akkaunti: eski Teachers/Students.userId bo‘lsa, yangi shaxs kartochkasiga (JSHSHIR bo‘yicha) bog‘lanadi.
 *
 * Xavfsizlik: eski bazadan faqat SELECT; eski parol xeshi umuman o‘qilmaydi. Hisobotda shaxsiy ma’lumot yo‘q (eski ID va kod).
 * Takror ishga tushirish xavfsiz: mavjud login o‘tkazib yuboriladi. `--apply` bitta tranzaksiyada.
 *
 * Sozlamalar: --report-dir=./import-reports  OLD_DB_HOST, OLD_DB_PORT, OLD_DB_NAME (standart: 127.0.0.1, 3306, davomat-new)
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
for (const dir of [process.cwd(), path.resolve(__dirname, '..')]) {
  const envFile = path.join(dir, '.env');
  if (fs.existsSync(envFile)) {
    require('dotenv').config({ path: envFile, quiet: true });
    break;
  }
}
const mysql = require('mysql2/promise');
const argon2 = require('argon2');

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    return match ? [match[1], match[2] ?? true] : [arg, true];
  }),
);
const APPLY = args.apply === true;
const CONFIRMED = args['confirm-backup'] === true;
const NO_TELEGRAM = args['no-telegram'] === true;
const DEFAULT_ROLE = typeof args['default-role'] === 'string' ? args['default-role'] : null;
const REPORT_DIR = typeof args['report-dir'] === 'string' ? args['report-dir'] : './import-reports';
const ROLES = ['SUPER_ADMIN', 'REGION_ADMIN', 'DISTRICT_ADMIN', 'SCHOOL_ADMIN', 'MAHALLA_INSPECTOR', 'TEACHER', 'STUDENT', 'USER'];

const fail = (message) => {
  throw new Error(message);
};
const clean = (v) => (v == null ? '' : String(v).trim());
const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);

/** Eski jadval ustunini nomi bo‘yicha topadi (katta-kichik harfga qaramaydi). */
function pick(columns, override, candidates) {
  if (override) {
    const found = columns.find((c) => c.toLowerCase() === String(override).toLowerCase());
    if (!found) fail(`--col: "${override}" ustuni eski Users jadvalida yo‘q`);
    return found;
  }
  for (const candidate of candidates) {
    const found = columns.find((c) => c.toLowerCase() === candidate.toLowerCase());
    if (found) return found;
  }
  return null;
}

/** Eski rol matnini yangi rolga o‘giradi (aniq --role-map ustun). null — aniqlab bo‘lmadi. */
function mapRole(raw, explicit) {
  const key = clean(raw).toLowerCase();
  if (explicit.has(key)) return explicit.get(key);
  if (!key) return null;
  if (/super/.test(key)) return 'SUPER_ADMIN';
  if (/region|viloyat|oblast/.test(key)) return 'REGION_ADMIN';
  if (/district|tuman|rayon/.test(key)) return 'DISTRICT_ADMIN';
  if (/inspector|mahalla|uchastk|inspektor/.test(key)) return 'MAHALLA_INSPECTOR';
  if (/school|maktab|director|direktor|dir\b|zavuch|principal/.test(key)) return 'SCHOOL_ADMIN';
  if (/teacher|oqituvchi|o‘qituvchi|o'qituvchi|ustoz|uchitel/.test(key)) return 'TEACHER';
  if (/student|oquvchi|o‘quvchi|o'quvchi/.test(key)) return 'STUDENT';
  if (/^(user|oddiy|member)$/.test(key)) return 'USER';
  return null;
}

/** +998XXXXXXXXX ko‘rinishi va kalit (ilovadagi normalizeUserPhone bilan bir xil). */
function normPhone(raw) {
  const digits = clean(raw).replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return null;
  return { phoneNumber: digits.length === 9 ? `+998${digits}` : `+${digits}`, phoneKey: digits.slice(-9) };
}

/** Eski login → yangi login qoidasi (kichik lotin, raqam, nuqta, pastki chiziq; 3–50). */
function normLogin(raw) {
  let v = clean(raw).toLowerCase().replace(/@.*$/, '').replace(/[^a-z0-9._]+/g, '.').replace(/^\.+|\.+$/g, '');
  if (v.length > 50) v = v.slice(0, 50);
  return /^[a-z0-9._]{3,50}$/.test(v) ? v : null;
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function generatePassword() {
  let result = '';
  for (let i = 0; i < 14; i++) result += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return `${result}9a`; // kamida 12 belgi, harf va raqam bor
}

function isActiveValue(raw) {
  if (raw === null || raw === undefined) return true;
  const v = clean(raw).toLowerCase();
  return !['0', 'false', 'blocked', 'inactive', 'no', 'bloklangan', 'faolsiz'].includes(v);
}

async function select(db, sql, params = []) {
  const [rows] = await db.query(sql, params);
  return rows;
}

async function main() {
  if (!process.env.OLD_DB_USER) fail('OLD_DB_USER va OLD_DB_PASSWORD berilishi kerak');
  for (const name of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
    if (!process.env[name]) fail(`${name} topilmadi: skriptni backend papkasidan ishga tushiring`);
  }
  if (APPLY && !CONFIRMED) fail('Yozishdan oldin yangi bazaning zaxira nusxasini oling va --confirm-backup qo‘shing');
  if (DEFAULT_ROLE && !ROLES.includes(DEFAULT_ROLE)) fail(`--default-role noto‘g‘ri. Mumkin: ${ROLES.join(', ')}`);

  const explicit = new Map();
  if (typeof args['role-map'] === 'string') {
    for (const pair of args['role-map'].split(',')) {
      const [from, to] = pair.split('=').map((x) => clean(x));
      if (!from || !ROLES.includes(to)) fail(`--role-map noto‘g‘ri: "${pair}". Yangi rol: ${ROLES.join(', ')}`);
      explicit.set(from.toLowerCase(), to);
    }
  }

  const oldDb = await mysql.createPool({
    host: process.env.OLD_DB_HOST || '127.0.0.1',
    port: Number(process.env.OLD_DB_PORT || 3306),
    user: process.env.OLD_DB_USER,
    password: process.env.OLD_DB_PASSWORD,
    database: process.env.OLD_DB_NAME || 'davomat-new',
    charset: 'utf8mb4',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 2,
  });
  const newDb = await mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    charset: 'utf8mb4',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 2,
  });

  const report = { mode: APPLY ? 'APPLY' : 'DRY-RUN', columns: {}, roles: {}, counts: {} };
  const problems = [];
  const counts = new Map();
  const problem = (id, code) => {
    problems.push([id, code]);
  };

  console.log(`Rejim: ${report.mode}`);
  console.log(`Eski baza : ${process.env.OLD_DB_NAME || 'davomat-new'} (faqat o‘qiladi)`);
  console.log(`Yangi baza: ${process.env.DB_DATABASE}@${process.env.DB_HOST}\n`);

  // 1) Eski ustunlar
  const columns = (await select(oldDb, 'SHOW COLUMNS FROM Users')).map((r) => r.Field);
  const col = {
    id: pick(columns, args['col-id'], ['id']),
    login: pick(columns, args['col-login'], ['username', 'login', 'userName', 'user_name', 'email', 'phone', 'phoneNumber']),
    role: pick(columns, args['col-role'], ['role', 'userRole', 'roleName', 'type', 'roleId']),
    fullname: pick(columns, args['col-fullname'], ['fullname', 'fullName', 'fio', 'name']),
    firstname: pick(columns, args['col-firstname'], ['firstname', 'firstName', 'first_name']),
    lastname: pick(columns, args['col-lastname'], ['lastname', 'lastName', 'last_name', 'surname']),
    middlename: pick(columns, args['col-middlename'], ['middlename', 'middleName', 'middle_name']),
    regionId: pick(columns, args['col-region'], ['regionId', 'region_id', 'viloyatId']),
    districtId: pick(columns, args['col-district'], ['districtId', 'district_id', 'tumanId']),
    schoolId: pick(columns, args['col-school'], ['schoolId', 'school_id', 'maktabId']),
    chatId: pick(columns, args['col-chat'], ['chatId', 'chatid', 'telegramId', 'telegram_id', 'tgId']),
    phone: pick(columns, args['col-phone'], ['phone', 'phoneNumber', 'phone_number', 'tel', 'telefon']),
    active: pick(columns, args['col-active'], ['isActive', 'active', 'enabled', 'status']),
  };
  if (!col.id || !col.login) fail('Eski Users jadvalida id yoki login ustuni topilmadi. --col-login=... bilan ko‘rsating.');
  report.columns = Object.fromEntries(Object.entries(col).map(([k, v]) => [k, v ?? '(topilmadi)']));
  console.log('Aniqlangan eski ustunlar:');
  for (const [k, v] of Object.entries(report.columns)) console.log(`  ${k.padEnd(11)} → ${v}`);
  console.log(`  (eski parol ustuni o‘qilmaydi; mavjud ustunlar: ${columns.length} ta)\n`);

  const wanted = Object.values(col).filter(Boolean);
  const rows = await select(oldDb, `SELECT ${[...new Set(wanted)].map((c) => `\`${c}\``).join(', ')} FROM Users ORDER BY \`${col.id}\``);
  counts.set('oldUsers', rows.length);

  // 2) Hududlar: eski ID → yangi ID (nomi bo‘yicha)
  const maps = { region: new Map(), district: new Map(), school: new Map() };
  const hasGeo = col.regionId || col.districtId || col.schoolId;
  if (hasGeo) {
    const newRegions = new Map((await select(newDb, 'SELECT id, name FROM regions')).map((r) => [r.name, r.id]));
    const newDistricts = new Map((await select(newDb, 'SELECT id, regionId, name FROM districts')).map((r) => [`${r.regionId}|${r.name}`, r.id]));
    const newSchools = new Map((await select(newDb, 'SELECT id, districtId, name FROM schools')).map((r) => [`${r.districtId}|${r.name}`, r.id]));
    for (const r of await select(oldDb, 'SELECT id, name_uz FROM Regions')) {
      const id = newRegions.get(clean(r.name_uz).slice(0, 150));
      if (id) maps.region.set(String(r.id), id);
    }
    for (const r of await select(oldDb, 'SELECT id, regionId, name_uz FROM Districts')) {
      const id = newDistricts.get(`${maps.region.get(String(r.regionId))}|${clean(r.name_uz).slice(0, 150)}`);
      if (id) maps.district.set(String(r.id), id);
    }
    for (const r of await select(oldDb, 'SELECT id, districtId, name_uz FROM Schools')) {
      const id = newSchools.get(`${maps.district.get(String(r.districtId))}|${clean(r.name_uz).slice(0, 200)}`);
      if (id) maps.school.set(String(r.id), id);
    }
  }
  const newSchoolDistrict = new Map((await select(newDb, 'SELECT s.id, s.districtId, d.regionId FROM schools s JOIN districts d ON d.id = s.districtId')).map((r) => [r.id, r]));

  // 3) Mavjud loginlar va Telegram ID'lar (yangi bazada)
  const existingLogins = new Set((await select(newDb, 'SELECT login FROM users')).map((r) => r.login));
  const takenTelegram = new Set((await select(newDb, 'SELECT telegramUserId FROM user_telegram_links')).map((r) => String(r.telegramUserId)));

  // 4) Har bir eski foydalanuvchini tahlil qilish
  const roleTally = new Map();
  const plan = [];
  const seenLogins = new Set();
  for (const row of rows) {
    const oldId = String(row[col.id]);
    const login = normLogin(row[col.login]);
    if (!login) {
      counts.set('skippedBadLogin', (counts.get('skippedBadLogin') ?? 0) + 1);
      problem(oldId, 'BAD_LOGIN');
      continue;
    }
    const rawRole = col.role ? clean(row[col.role]) : '';
    let role = col.role ? mapRole(rawRole, explicit) : DEFAULT_ROLE;
    if (!role && DEFAULT_ROLE) role = DEFAULT_ROLE;
    tally(roleTally, `${rawRole || '(bo‘sh)'} → ${role ?? 'ANIQLANMADI'}`);
    if (!role) {
      counts.set('skippedNoRole', (counts.get('skippedNoRole') ?? 0) + 1);
      problem(oldId, 'ROLE_NOT_MAPPED');
      continue;
    }

    // Hudud
    let regionId = col.regionId && row[col.regionId] != null ? (maps.region.get(String(row[col.regionId])) ?? null) : null;
    let districtId = col.districtId && row[col.districtId] != null ? (maps.district.get(String(row[col.districtId])) ?? null) : null;
    let schoolId = col.schoolId && row[col.schoolId] != null ? (maps.school.get(String(row[col.schoolId])) ?? null) : null;
    const hadScope = [col.regionId, col.districtId, col.schoolId].some((c) => c && row[c] != null && clean(row[c]) !== '' && clean(row[c]) !== '0');
    if (schoolId) {
      const s = newSchoolDistrict.get(schoolId);
      districtId = null; // maktab biriktirilsa, tuman/viloyat maktabdan olinadi
      regionId = null;
      void s;
    } else if (districtId) regionId = null;
    const needScope = { REGION_ADMIN: regionId, DISTRICT_ADMIN: districtId, SCHOOL_ADMIN: schoolId, TEACHER: schoolId };
    if (role in needScope && !needScope[role]) {
      counts.set('skippedNoScope', (counts.get('skippedNoScope') ?? 0) + 1);
      problem(oldId, hadScope ? 'SCOPE_NOT_FOUND_IN_NEW_SYSTEM' : 'ROLE_NEEDS_SCOPE');
      continue;
    }
    if (role === 'SUPER_ADMIN') {
      regionId = districtId = schoolId = null;
    }

    // Ism
    let firstName = col.firstname ? clean(row[col.firstname]) : '';
    let lastName = col.lastname ? clean(row[col.lastname]) : '';
    let middleName = col.middlename ? clean(row[col.middlename]) : '';
    if (!firstName && !lastName && col.fullname) {
      const parts = clean(row[col.fullname]).split(/\s+/).filter(Boolean);
      lastName = parts[0] ?? '';
      firstName = parts[1] ?? '';
      middleName = parts.slice(2).join(' ');
    }
    const cut = (v) => (v ? v.slice(0, 100) : null);

    const phone = col.phone ? normPhone(row[col.phone]) : null;
    const chat = col.chatId ? clean(row[col.chatId]) : '';

    plan.push({
      oldId,
      login,
      role,
      regionId,
      districtId,
      schoolId,
      firstName: cut(firstName),
      lastName: cut(lastName),
      middleName: cut(middleName),
      isActive: col.active ? isActiveValue(row[col.active]) : true,
      phone,
      chat: /^\d{5,15}$/.test(chat) ? chat : null,
    });
  }

  // 5) Loginlar to‘qnashuvi
  const toCreate = [];
  for (const user of plan) {
    if (existingLogins.has(user.login)) {
      counts.set('alreadyExists', (counts.get('alreadyExists') ?? 0) + 1);
      continue;
    }
    if (seenLogins.has(user.login)) {
      counts.set('skippedDuplicateLogin', (counts.get('skippedDuplicateLogin') ?? 0) + 1);
      problem(user.oldId, 'DUPLICATE_LOGIN_IN_OLD');
      continue;
    }
    seenLogins.add(user.login);
    toCreate.push(user);
  }
  counts.set('toCreate', toCreate.length);
  report.roles = Object.fromEntries([...roleTally.entries()].sort((a, b) => b[1] - a[1]));

  // 6) Yozish
  const passwords = [];
  const conn = await newDb.getConnection();
  try {
    if (APPLY) await conn.beginTransaction();
    const created = new Map(); // eski id → yangi user id
    for (const user of toCreate) {
      const password = generatePassword();
      let newId = null;
      if (APPLY) {
        const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
        const [res] = await conn.query(
          `INSERT INTO users (login, firstName, lastName, middleName, passwordHash, isActive, mustChangePassword, role, regionId, districtId, schoolId, phoneNumber, phoneKey)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          [user.login, user.firstName, user.lastName, user.middleName, hash, user.isActive ? 1 : 0, user.role, user.regionId, user.districtId, user.schoolId, user.phone?.phoneNumber ?? null, user.phone?.phoneKey ?? null],
        );
        newId = res.insertId;
        created.set(user.oldId, newId);
        passwords.push([user.login, user.role, password]);
      }
      // Telegram
      if (!NO_TELEGRAM && user.chat) {
        if (takenTelegram.has(user.chat)) {
          counts.set('telegramTaken', (counts.get('telegramTaken') ?? 0) + 1);
          problem(user.oldId, 'TELEGRAM_ID_ALREADY_LINKED');
        } else {
          takenTelegram.add(user.chat);
          counts.set('telegramToLink', (counts.get('telegramToLink') ?? 0) + 1);
          if (APPLY) {
            await conn.query('INSERT INTO user_telegram_links (userId, telegramUserId, language) VALUES (?, ?, ?)', [newId, user.chat, 'uz']);
          }
        }
      }
    }

    // O‘qituvchi/o‘quvchi akkauntini shaxs kartochkasiga bog‘lash (eski Teachers/Students.userId → JSHSHIR)
    for (const [table, membership] of [['Teachers', 'TEACHER'], ['Students', 'STUDENT']]) {
      let linked = false;
      try {
        const cols = (await select(oldDb, `SHOW COLUMNS FROM ${table}`)).map((r) => r.Field);
        linked = cols.includes('userId') && cols.includes('pnfl');
      } catch {
        /* jadval yo‘q */
      }
      if (!linked || toCreate.length === 0) continue;
      const oldUserIds = toCreate.map((u) => u.oldId);
      const links = await select(oldDb, `SELECT userId, pnfl FROM ${table} WHERE userId IN (?) AND pnfl IS NOT NULL`, [oldUserIds]);
      for (const link of links) {
        const user = toCreate.find((u) => u.oldId === String(link.userId));
        const pnfl = clean(link.pnfl).replace(/\D/g, '');
        if (!user || pnfl.length !== 14) continue;
        const [person] = await select(newDb, 'SELECT id FROM persons WHERE pnfl = ? AND deletedAt IS NULL', [pnfl]);
        if (!person) {
          counts.set('personNotFound', (counts.get('personNotFound') ?? 0) + 1);
          problem(user.oldId, `${membership}_PERSON_NOT_FOUND`);
          continue;
        }
        const [taken] = await select(newDb, 'SELECT userId FROM user_person_links WHERE personId = ?', [person.id]);
        if (taken) {
          counts.set('personAlreadyLinked', (counts.get('personAlreadyLinked') ?? 0) + 1);
          problem(user.oldId, 'PERSON_ALREADY_LINKED_TO_OTHER_USER');
          continue;
        }
        counts.set(`${membership.toLowerCase()}Links`, (counts.get(`${membership.toLowerCase()}Links`) ?? 0) + 1);
        const newId = created.get(user.oldId);
        if (APPLY && newId) {
          await conn.query('INSERT IGNORE INTO user_person_links (userId, personId) VALUES (?, ?)', [newId, person.id]);
        }
      }
    }
    if (APPLY) await conn.commit();
  } catch (error) {
    if (APPLY) await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }

  // 7) Hisobot
  console.log('Rollar (eski → yangi):');
  for (const [k, v] of Object.entries(report.roles)) console.log(`  ${String(v).padStart(5)}  ${k}`);
  console.log('\nNatija:');
  for (const [k, v] of counts.entries()) console.log(`  ${String(v).padStart(6)}  ${k}`);
  if (problems.length > 0) {
    const byCode = new Map();
    for (const [, code] of problems) tally(byCode, code);
    console.log('\nMuammolar:');
    for (const [k, v] of [...byCode.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${k}`);
  }

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = path.join(REPORT_DIR, `users-${report.mode.toLowerCase()}-${stamp}`);
  report.counts = Object.fromEntries(counts);
  fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
  fs.writeFileSync(`${base}-problems.csv`, ['legacyUserId,code', ...problems.map((p) => p.join(','))].join('\n'), { mode: 0o600 });
  console.log(`\nHisobot: ${base}.json`);
  console.log(`Muammolar ro‘yxati (shaxsiy ma’lumotsiz): ${base}-problems.csv`);
  if (APPLY && passwords.length > 0) {
    const file = path.join(REPORT_DIR, `users-passwords-${stamp}.csv`);
    fs.writeFileSync(file, ['login,role,vaqtinchalikParol', ...passwords.map((p) => p.join(','))].join('\n'), { mode: 0o600 });
    console.log(`\nVAQTINCHALIK PAROLLAR (faqat shu safar): ${file}`);
    console.log('Ularni xodimlarga yetkazing va faylni o‘chiring. Birinchi kirishda parol almashtiriladi.');
  }
  console.log(APPLY ? '\nYOZILDI. Tekshirib chiqing.' : '\nBu QURUQ rejim edi: hech narsa yozilmadi. Yozish uchun: --apply --confirm-backup');
  await oldDb.end();
  await newDb.end();
}

main().catch((error) => {
  console.error(`\nXATO: ${error.message}`);
  process.exit(1);
});
