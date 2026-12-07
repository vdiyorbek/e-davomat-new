#!/usr/bin/env node
'use strict';

/**
 * Shaxs rasmlarini tekshiradi: bazada rasm manzili bor, lekin fayl serverda topilmaydigan o‘quvchilar/o‘qituvchilar.
 * Ota-onaga xabar rasm bilan ketishi uchun fayl `uploads/persons/<uuid>.jpg` da bo‘lishi kerak.
 *
 * Ishlatish (backend papkasidan; `.env` shu yerdan o‘qiladi):
 *   node scripts/check-person-photos.cjs                 # faqat hisobot
 *   node scripts/check-person-photos.cjs --copy-legacy   # fayl eski `private_uploads/persons` da bo‘lsa — `uploads/persons` ga ko‘chiradi
 *
 * Hisobot shaxsiy ma’lumotsiz: faqat shaxs ID va muammo kodi (`./import-reports/person-photos-*.csv`).
 */

const fs = require('node:fs');
const path = require('node:path');
for (const dir of [process.cwd(), path.resolve(__dirname, '..')]) {
  const envFile = path.join(dir, '.env');
  if (fs.existsSync(envFile)) {
    require('dotenv').config({ path: envFile, quiet: true });
    break;
  }
}
const mysql = require('mysql2/promise');

const COPY = process.argv.includes('--copy-legacy');
const ROOT = process.cwd();
const NEW_DIR = path.join(ROOT, 'uploads', 'persons');
const OLD_DIR = path.join(ROOT, 'private_uploads', 'persons');

/** Ilovadagi getVersion bilan bir xil: `...?v=<uuid>` yoki `<uuid>`. */
function versionOf(photoUrl) {
  const match = /[?&]v=([0-9a-f-]{36})/i.exec(photoUrl) ?? /^([0-9a-f-]{36})$/i.exec(photoUrl);
  return match ? match[1] : null;
}

async function main() {
  for (const name of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
    if (!process.env[name]) throw new Error(`${name} topilmadi: skriptni backend papkasidan ishga tushiring`);
  }
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    charset: 'utf8mb4',
  });
  const [rows] = await db.query('SELECT id, photoUrl FROM persons WHERE photoUrl IS NOT NULL AND deletedAt IS NULL');
  await db.end();

  const counts = { total: rows.length, ok: 0, okLegacy: 0, copied: 0, badUrl: 0, missing: 0 };
  const problems = [];
  for (const row of rows) {
    const version = versionOf(String(row.photoUrl));
    if (!version) {
      counts.badUrl++;
      problems.push([row.id, 'BAD_PHOTO_URL']);
      continue;
    }
    const file = `${version}.jpg`;
    if (fs.existsSync(path.join(NEW_DIR, file))) {
      counts.ok++;
    } else if (fs.existsSync(path.join(OLD_DIR, file))) {
      if (COPY) {
        fs.mkdirSync(NEW_DIR, { recursive: true });
        fs.copyFileSync(path.join(OLD_DIR, file), path.join(NEW_DIR, file));
        counts.copied++;
      } else {
        counts.okLegacy++;
        problems.push([row.id, 'ONLY_IN_PRIVATE_UPLOADS']);
      }
    } else {
      counts.missing++;
      problems.push([row.id, 'FILE_MISSING']);
    }
  }

  console.log(`Papka: ${NEW_DIR}`);
  console.log('Natija:');
  for (const [k, v] of Object.entries(counts)) console.log(`  ${String(v).padStart(7)}  ${k}`);
  fs.mkdirSync('./import-reports', { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = `./import-reports/person-photos-${stamp}.csv`;
  fs.writeFileSync(file, ['personId,code', ...problems.map((p) => p.join(','))].join('\n'), { mode: 0o600 });
  console.log(`\nMuammolar ro‘yxati (shaxsiy ma’lumotsiz): ${file}`);
  if (counts.okLegacy) console.log('ONLY_IN_PRIVATE_UPLOADS: yangi versiya bu rasmlarni o‘zi o‘qiydi; xohlasangiz --copy-legacy bilan ko‘chiring.');
  if (counts.missing) console.log('FILE_MISSING: rasm fayli serverda yo‘q — ularni import-photos.cjs bilan qayta yuklash yoki o‘quvchi kartochkasidan qayta yuklash kerak.');
}

main().catch((error) => {
  console.error(`\nXATO: ${error.message}`);
  process.exit(1);
});
