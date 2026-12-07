#!/usr/bin/env node
/**
 * BIR MARTALIK tuzatish: bazadagi MAHALLIY vaqtda yozilgan vaqt ustunlarini UTC ga o‘giradi.
 *
 * Nima uchun: ilova sanalarni UTC deb o‘qiydi, lekin server MySQL’i Toshkent vaqtida ishlagani uchun
 * `DEFAULT CURRENT_TIMESTAMP` va `NOW()` bilan yozilgan vaqtlar (createdAt, updatedAt, readAt, …)
 * ekranda 5 soat oldinda ko‘rinadi. Yangi kod UTC sessiyada ishlaydi; bu skript ESKI qatorlarni to‘g‘rilaydi.
 *
 * Qaysi ustunlar: (1) `DEFAULT CURRENT_TIMESTAMP` yoki `ON UPDATE CURRENT_TIMESTAMP` bo‘lgan barchasi
 * (avtomatik topiladi), (2) kodda `NOW()` bilan yoziladigan ro‘yxatdagi ustunlar. Ilova JavaScript’dan
 * yozadigan ustunlar (eventAt, pushLastReceivedAt, …) allaqachon UTC — ularga TEGILMAYDI.
 *
 * Xavfsizlik: odatda quruq rejim (hech narsa o‘zgarmaydi); yozish uchun `--apply --confirm-backup`;
 * ikkinchi marta ishga tushmaydi (belgi jadvali); shaxsiy ma’lumot chiqarilmaydi.
 *
 * ILOVA TO‘XTATILGAN holatda ishga tushiring (edavomat-* jarayonlari), aks holda yangi yozuvlar aralashadi.
 *
 *   node scripts/fix-db-timestamps.cjs                      # quruq: nimalar o‘zgarishini ko‘rsatadi
 *   node scripts/fix-db-timestamps.cjs --apply --confirm-backup
 *   --offset-hours=5   (standart: serverning UTC dan farqi, avtomatik)
 *   --skip-parent      ota-onalar (parent_*) jadvallarini o‘tkazib yuboradi (faqat ParentUtcTimestamps migratsiyasining
 *                      eski versiyasi allaqachon ularni o‘girgan bo‘lsa kerak)
 */
'use strict';

const fs = require('fs');
const path = require('path');

try {
  for (const file of [path.join(process.cwd(), '.env'), path.join(__dirname, '..', '.env')]) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
    break;
  }
} catch {
  /* .env bo‘lmasa muhit o‘zgaruvchilari ishlatiladi */
}
const mysql = require('mysql2/promise');

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const APPLY = args.apply === true;
if (APPLY && args['confirm-backup'] !== true) {
  console.error('XATO: yozishdan oldin zaxira oling va `--confirm-backup` bayrog‘ini qo‘shing');
  process.exit(1);
}

/** Kodda `NOW()` bilan yoziladigan (standart qiymati yo‘q) ustunlar. */
const NOW_WRITTEN = [
  ['announcement_recipients', 'doneAt'],
  ['announcements', 'remindedAt'],
  ['notifications', 'readAt'],
  ['schools', 'lateThresholdUpdatedAt'],
  ['event_compaction_runs', 'finishedAt'],
  // Ota-onalar tizimi (oldingi versiyalarda NOW() bilan yozilgan)
  ['parent_messages', 'sentAt'],
  ['parent_payments', 'paidAt'],
  ['parent_broadcasts', 'canceledAt'],
  ['parent_telegram_links', 'blockedAt'],
  ['parent_usage', 'noticeAt'],
  // Ota-onalar jadvallari standart qiymati keyinroq UTC ga o‘tgan bo‘lishi mumkin (migratsiya tartibiga bog‘liq emas)
  ['parent_messages', 'createdAt'],
  ['parent_payments', 'createdAt'],
  ['parent_broadcasts', 'createdAt'],
  ['parent_telegram_links', 'createdAt'],
  ['parent_reminders', 'sentAt'],
];
const CHUNK = 20000;

async function main() {
  for (const name of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
    if (!process.env[name]) { console.error(`XATO: ${name} topilmadi (skriptni backend papkasidan ishga tushiring)`); process.exit(1); }
  }
  const db = await mysql.createPool({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, charset: 'utf8mb4', connectionLimit: 2,
  });
  const schema = process.env.DB_DATABASE;
  const [[offsetRow]] = await db.query('SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS sec');
  const offsetSeconds = args['offset-hours'] ? Number(args['offset-hours']) * 3600 : Number(offsetRow.sec);
  console.log(`Rejim: ${APPLY ? 'APPLY (yoziladi)' : 'QURUQ (hech narsa o‘zgarmaydi)'}`);
  console.log(`Baza: ${schema}; sessiya vaqti UTC dan ${offsetSeconds / 3600} soat farq qiladi\n`);
  if (offsetSeconds === 0) {
    console.log('Server UTC da ishlayapti — o‘giriladigan narsa yo‘q.');
    await db.end();
    return;
  }

  await db.query(`CREATE TABLE IF NOT EXISTS app_timestamp_fix (
    id tinyint unsigned NOT NULL PRIMARY KEY, appliedAt datetime(3) NOT NULL, offsetSeconds int NOT NULL, columnsFixed int NOT NULL)`);
  const [[done]] = await db.query('SELECT appliedAt, columnsFixed FROM app_timestamp_fix WHERE id = 1').then((r) => [r[0].length ? [r[0][0]] : [undefined]]);
  if (done) {
    console.log(`Bu tuzatish ALLAQACHON bajarilgan (${done.appliedAt}, ${done.columnsFixed} ustun). Qayta ishga tushirilmaydi.`);
    await db.end();
    return;
  }

  const [auto] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND DATA_TYPE IN ('datetime', 'timestamp')
        AND (COLUMN_DEFAULT LIKE 'CURRENT_TIMESTAMP%' OR EXTRA LIKE '%on update%')
        AND TABLE_NAME NOT IN ('schema_migrations', 'app_timestamp_fix')`,
    [schema],
  );
  const [existing] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND DATA_TYPE IN ('datetime', 'timestamp')`,
    [schema],
  );
  const exists = new Set(existing.map((r) => `${r.t}.${r.c}`));
  const wanted = new Map();
  for (const r of auto) wanted.set(`${r.t}.${r.c}`, { t: r.t, c: r.c, how: 'standart' });
  for (const [t, c] of NOW_WRITTEN) if (exists.has(`${t}.${c}`)) wanted.set(`${t}.${c}`, { t, c, how: 'NOW()' });
  if (args['skip-parent'] === true) for (const key of [...wanted.keys()]) if (key.startsWith('parent_')) wanted.delete(key);

  const byTable = new Map();
  for (const w of wanted.values()) byTable.set(w.t, [...(byTable.get(w.t) ?? []), w.c]);

  let totalColumns = 0;
  const plan = [];
  for (const [table, columns] of [...byTable.entries()].sort()) {
    const [[count]] = await db.query(`SELECT COUNT(*) AS n FROM \`${table}\``);
    const [pk] = await db.query(
      `SELECT COLUMN_NAME AS c, DATA_TYPE AS d, EXTRA AS e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_KEY = 'PRI'`,
      [schema, table],
    );
    const idColumn = pk.length === 1 && /int/.test(pk[0].d) ? pk[0].c : null;
    plan.push({ table, columns, rows: Number(count.n), idColumn });
    totalColumns += columns.length;
    console.log(`${String(table).padEnd(40)} ${String(count.n).padStart(10)} qator · ${columns.join(', ')}${idColumn ? '' : '  (bir yo‘la)'}`);
  }
  console.log(`\nJami: ${plan.length} jadval, ${totalColumns} ustun. Har bir qiymat ${offsetSeconds / 3600} soatga orqaga suriladi.`);
  if (!APPLY) {
    console.log('\nBu QURUQ rejim edi. Yozish uchun: --apply --confirm-backup');
    await db.end();
    return;
  }

  const started = Date.now();
  for (const item of plan) {
    const set = item.columns.map((c) => `\`${c}\` = IF(\`${c}\` IS NULL, NULL, DATE_SUB(\`${c}\`, INTERVAL ? SECOND))`).join(', ');
    const params = item.columns.map(() => offsetSeconds);
    if (item.idColumn) {
      const [[range]] = await db.query(`SELECT MIN(\`${item.idColumn}\`) AS lo, MAX(\`${item.idColumn}\`) AS hi FROM \`${item.table}\``);
      if (range.lo === null) continue;
      for (let from = Number(range.lo); from <= Number(range.hi); from += CHUNK) {
        await db.query(`UPDATE \`${item.table}\` SET ${set} WHERE \`${item.idColumn}\` >= ? AND \`${item.idColumn}\` < ?`, [...params, from, from + CHUNK]);
      }
    } else {
      await db.query(`UPDATE \`${item.table}\` SET ${set}`, params);
    }
    console.log(`  ${item.table}: tayyor`);
  }
  await db.query('INSERT INTO app_timestamp_fix (id, appliedAt, offsetSeconds, columnsFixed) VALUES (1, UTC_TIMESTAMP(3), ?, ?)', [offsetSeconds, totalColumns]);
  console.log(`\nTAYYOR: ${totalColumns} ustun o‘girildi (${Math.round((Date.now() - started) / 1000)} s). Endi yangi versiyani ishga tushiring.`);
  await db.end();
}

main().catch((error) => { console.error(`\nXATO: ${error.message}`); process.exit(1); });
