#!/usr/bin/env node
'use strict';

/**
 * Eski tizimdagi Telegram ota-onalarni (ro‘yxatdan o‘tgan va to‘lov qilganlar) yangi tizimga ko‘chirish.
 *
 *   Parents.chatid           → parent_telegram_links.telegramUserId/chatId  (bot xabar yubora oladi)
 *   Parents.phoneNumber      → phoneKey (oxirgi 9 raqam): farzandlar telefon bo‘yicha topiladi
 *   Parents.premiumUntil/Plan→ parent_payments (PAID, `legacy:<eski id>`): obuna muddati saqlanadi
 *   Parents.freeUsedThisMonth→ parent_usage (faqat joriy oy uchun)
 *
 * Oldin `import-legacy.cjs` (o‘quvchilar va ota/ona telefonlari) bajarilgan bo‘lishi kerak —
 * aks holda ota-ona farzandini topa olmaydi (hisobotda ko‘rsatiladi).
 *
 * Ishlatish (backend papkasidan):
 *   OLD_DB_USER=... OLD_DB_PASSWORD=... node scripts/import-legacy-parents.cjs                       # QURUQ rejim
 *   OLD_DB_USER=... OLD_DB_PASSWORD=... node scripts/import-legacy-parents.cjs --apply --confirm-backup
 *
 * Xavfsizlik:
 *  • Eski bazadan faqat SELECT va faqat kerakli ustunlar (ism, username va h.k. o‘qilmaydi).
 *  • Hisobot va muammolar ro‘yxati shaxsiy ma’lumotsiz: faqat eski ID va kod.
 *  • Takror ishga tushirish xavfsiz: mavjud yozuvlarga tegilmaydi, faqat yetishmaydiganlari qo‘shiladi.
 *  • `--apply` bitta tranzaksiyada: xato bo‘lsa hech narsa yozilmaydi.
 *
 * Sozlamalar (ixtiyoriy):
 *   --old-tz-offset=5        eski bazadagi vaqtlar qaysi soat mintaqasida (standart +5, Toshkent)
 *   --link-children          telefoni yangi tizimdagi ota/ona telefonlariga mos kelmaganlarni eski `ParentStudents`
 *                            bo‘yicha farzandiga bog‘lash (o‘quvchi JSHSHIR orqali topiladi; ota/ona telefoni o‘quvchining
 *                            BO‘SH ota yoki ona o‘rniga yoziladi; mavjud telefonlar o‘zgartirilmaydi)
 *   --rebind-full            (--link-children bilan) o‘quvchining ota va ona o‘rinlari band bo‘lsa, ota-onaning havolasi
 *                            o‘quvchi ota/onasining telefon kalitiga ko‘chiriladi (ota-onaning o‘z raqami havolada saqlanmaydi)
 *   --scan-old-phones        (--link-children bilan) eski `Students` dagi ota/ona telefon matnlarining HAMMA raqamlari bo‘yicha ham
 *                            farzand qidiriladi (ParentStudents da bo‘lmagan, lekin telefoni o‘quvchida bor ota-onalar uchun)
 *   --inactive-as-active     isActive=0 ota-onalarni ham faol qilib olish (standart: bloklangan sifatida olinadi)
 *   --report-dir=./import-reports
 *   OLD_DB_HOST, OLD_DB_PORT, OLD_DB_NAME (standart: 127.0.0.1, 3306, davomat-new)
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

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    return match ? [match[1], match[2] ?? true] : [arg, true];
  }),
);
const APPLY = args.apply === true;
const CONFIRMED = args['confirm-backup'] === true;
const OLD_TZ = Number(typeof args['old-tz-offset'] === 'string' ? args['old-tz-offset'] : 5);
const INACTIVE_AS_ACTIVE = args['inactive-as-active'] === true;
const SCAN_OLD_PHONES = args['scan-old-phones'] === true;
const LINK_CHILDREN = args['link-children'] === true || SCAN_OLD_PHONES;
const REBIND_FULL = args['rebind-full'] === true;
const REPORT_DIR = typeof args['report-dir'] === 'string' ? args['report-dir'] : './import-reports';
const LANGUAGES = new Map(['uz', 'uz-Cyrl', 'ru', 'en', 'kk', 'ky', 'tg'].map((l) => [l.toLowerCase(), l]));
const CHUNK = 500;

const fail = (message) => {
  throw new Error(message);
};

/** Oxirgi 9 raqam yoki null (ilovadagi phoneKeyOf bilan bir xil). */
function phoneKeyOf(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : null;
}

/** Eski baza vaqti (satr, OLD_TZ mintaqasida) → UTC Date yoki null. */
function legacyDate(value) {
  if (!value || /^0000/.test(String(value))) return null;
  const iso = String(value).trim().replace(' ', 'T');
  const sign = OLD_TZ >= 0 ? '+' : '-';
  const hh = String(Math.abs(OLD_TZ)).padStart(2, '0');
  const date = new Date(`${iso.length === 10 ? `${iso}T00:00:00` : iso}${sign}${hh}:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const utc = (date) => date.toISOString().slice(0, 23).replace('T', ' ');
const tally = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const normPnfl = (value) => {
  const d = String(value ?? '').replace(/\D/g, '');
  return d.length === 14 ? d : null;
};
const tashkentMonth = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 7);

function planOf(raw) {
  const months = /^(\d+)\s*m/i.exec(String(raw ?? ''))?.[1];
  const n = months ? Number(months) : 1;
  return { plan: n >= 12 ? 'YEAR' : 'MONTH', months: Math.max(1, Math.min(n, 120)) };
}

async function main() {
  if (!process.env.OLD_DB_USER) fail('OLD_DB_USER va OLD_DB_PASSWORD berilishi kerak');
  for (const name of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
    if (!process.env[name]) fail(`${name} topilmadi: skriptni backend papkasidan ishga tushiring`);
  }
  if (APPLY && !CONFIRMED) fail('Yozishdan oldin yangi bazaning zaxira nusxasini oling va --confirm-backup qo‘shing');

  const oldDb = await mysql.createPool({
    host: process.env.OLD_DB_HOST || '127.0.0.1',
    port: Number(process.env.OLD_DB_PORT || 3306),
    user: process.env.OLD_DB_USER,
    password: process.env.OLD_DB_PASSWORD,
    database: process.env.OLD_DB_NAME || 'davomat-new',
    charset: 'utf8mb4',
    dateStrings: true,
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
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 2,
  });
  newDb.on('connection', (connection) => connection.query("SET time_zone = '+00:00'"));

  const report = { mode: APPLY ? 'APPLY' : 'DRY-RUN', counts: {}, planDistribution: {}, activeUntilByMonth: {} };
  const problems = [];
  const problem = (legacyId, code) => problems.push([legacyId, code]);
  const reasonOf = new Map(); // eski ota-ona id → oxirgi sabab kodi (to‘lov qilganlar tahlili uchun)
  const paidRows = [];
  const count = (key, n = 1) => (report.counts[key] = (report.counts[key] ?? 0) + n);

  console.log(`Rejim: ${report.mode}`);
  console.log(`Eski baza : ${process.env.OLD_DB_NAME || 'davomat-new'} (faqat o‘qiladi)`);
  console.log(`Yangi baza: ${process.env.DB_DATABASE}@${process.env.DB_HOST}\n`);

  // 1) Eski ota-onalar (faqat kerakli ustunlar)
  const [rows] = await oldDb.query(
    `SELECT id, chatid, phoneNumber, language, isActive, premiumUntil, premiumPlan, freeUsedThisMonth, freePeriodYm
       FROM Parents ORDER BY id`,
  );
  count('oldParents', rows.length);

  // 2) Bir chatid bir necha qatorda bo‘lsa — obunasi uzoqrog‘i (keyin yangisi) olinadi.
  const byChat = new Map();
  for (const row of rows) {
    const chat = String(row.chatid ?? '').trim();
    if (!/^\d{5,15}$/.test(chat)) {
      count('skippedNoChatId');
      problem(row.id, 'NO_VALID_CHAT_ID');
      continue;
    }
    const prev = byChat.get(chat);
    const until = (r) => legacyDate(r.premiumUntil)?.getTime() ?? 0;
    if (!prev) byChat.set(chat, row);
    else {
      count('duplicateChatIds');
      problem(row.id, 'DUPLICATE_CHAT_ID');
      if (until(row) > until(prev) || (until(row) === until(prev) && row.id > prev.id)) byChat.set(chat, row);
    }
  }

  const conn = await newDb.getConnection();
  const month = tashkentMonth();
  const now = new Date();
  try {
    if (APPLY) await conn.beginTransaction();

    // Yangi bazada allaqachon bor Telegram akkauntlar
    const [existingRows] = await conn.query('SELECT id, telegramUserId, phoneKey FROM parent_telegram_links');
    const existing = new Map(existingRows.map((r) => [String(r.telegramUserId), Number(r.id)]));
    const existingPhone = new Map(existingRows.map((r) => [String(r.telegramUserId), r.phoneKey]));
    const [paidLegacy] = await conn.query("SELECT telegramChargeId FROM parent_payments WHERE telegramChargeId LIKE 'legacy:%'");
    const legacyPaid = new Set(paidLegacy.map((r) => r.telegramChargeId));

    const entries = [...byChat.entries()];
    const linkIds = new Map(); // chat -> link id (yangi yoki mavjud)

    // 3) Havolalar
    for (let i = 0; i < entries.length; i += CHUNK) {
      const part = entries.slice(i, i + CHUNK);
      const fresh = [];
      for (const [chat, row] of part) {
        if (existing.has(chat)) {
          count('alreadyLinked');
          linkIds.set(chat, existing.get(chat));
          continue;
        }
        const phoneKey = phoneKeyOf(row.phoneNumber);
        if (!phoneKey) {
          count('noPhone');
          problem(row.id, 'NO_PHONE');
        }
        const language = LANGUAGES.get(String(row.language ?? '').toLowerCase()) ?? 'uz';
        const blocked = !INACTIVE_AS_ACTIVE && Number(row.isActive) === 0;
        if (blocked) count('inactiveBlocked');
        fresh.push([chat, chat, phoneKey, language, blocked ? utc(now) : null]);
      }
      if (fresh.length === 0) continue;
      count('linksToCreate', fresh.length);
      if (APPLY) {
        await conn.query(
          `INSERT INTO parent_telegram_links (telegramUserId, chatId, phoneKey, language, blockedAt) VALUES ?`,
          [fresh],
        );
        const [created] = await conn.query('SELECT id, telegramUserId FROM parent_telegram_links WHERE telegramUserId IN (?)', [
          fresh.map((f) => f[0]),
        ]);
        for (const r of created) linkIds.set(String(r.telegramUserId), Number(r.id));
      }
    }

    // 4) Obunalar va bepul limit
    for (const [chat, row] of entries) {
      const linkId = linkIds.get(chat);
      const until = legacyDate(row.premiumUntil);
      if (until && until.getTime() > now.getTime()) {
        const { plan, months } = planOf(row.premiumPlan);
        const chargeId = `legacy:${row.id}`;
        report.planDistribution[plan] = (report.planDistribution[plan] ?? 0) + 1;
        const ym = utc(until).slice(0, 7);
        report.activeUntilByMonth[ym] = (report.activeUntilByMonth[ym] ?? 0) + 1;
        if (legacyPaid.has(chargeId)) count('subscriptionsAlready');
        else {
          count('subscriptionsToCreate');
          if (APPLY && linkId) {
            const start = new Date(until.getTime());
            start.setUTCMonth(start.getUTCMonth() - months);
            await conn.query(
              `INSERT INTO parent_payments (linkId, plan, amount, status, telegramChargeId, providerChargeId, periodStart, periodEnd, paidAt)
               VALUES (?, ?, 0, 'PAID', ?, 'legacy', ?, ?, UTC_TIMESTAMP(3))`,
              [linkId, plan, chargeId, utc(start), utc(until)],
            );
          }
        }
      } else if (until) count('subscriptionsExpiredSkipped');

      const used = Number(row.freeUsedThisMonth ?? 0);
      if (used > 0 && String(row.freePeriodYm ?? '') === month) {
        count('usageToCreate');
        if (APPLY && linkId) {
          await conn.query(
            'INSERT INTO parent_usage (linkId, month, `used`) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE `used` = GREATEST(`used`, VALUES(`used`))',
            [linkId, month, Math.min(used, 65000)],
          );
        }
      }
    }

    // 4b) Eski ParentStudents bo‘yicha farzandga bog‘lash (telefon mos kelmaganlar uchun)
    // phoneKey → maktabda ota-ona xabarlari yoqilganmi (bog‘lash natijasida farzand topiladigan raqamlar)
    const resolved = new Map();
    const effectiveKey = new Map(); // eski ota-ona id → farzandni topadigan telefon kaliti (ko‘chirilganda)
    const rebinds = [];
    if (LINK_CHILDREN) {
      const [oldLinks] = await oldDb.query(
        'SELECT ps.parentId, s.pnfl FROM ParentStudents ps JOIN Students s ON s.id = ps.studentId',
      );
      const pnflsByParent = new Map();
      for (const r of oldLinks) {
        const pnfl = normPnfl(r.pnfl);
        if (!pnfl) {
          count('oldChildBadPnfl');
          continue;
        }
        const key = String(r.parentId);
        if (!pnflsByParent.has(key)) pnflsByParent.set(key, new Set());
        pnflsByParent.get(key).add(pnfl);
      }
      if (SCAN_OLD_PHONES) {
        // Eski o‘quvchilarning ota/ona telefon matnlaridagi HAMMA 9 xonali kalitlar (bir nechta raqam yozilgan bo‘lishi mumkin).
        const [oldStudents] = await oldDb.query('SELECT pnfl, fatherPhone, matherPhone FROM Students');
        const byKey = new Map();
        for (const st of oldStudents) {
          const pnfl = normPnfl(st.pnfl);
          if (!pnfl) continue;
          for (const field of [st.fatherPhone, st.matherPhone]) {
            const digits = String(field ?? '').replace(/\D/g, '');
            for (let i = 0; i + 9 <= digits.length && i < 40; i++) {
              const key = digits.slice(i, i + 9);
              if (!byKey.has(key)) byKey.set(key, new Set());
              byKey.get(key).add(pnfl);
            }
          }
        }
        for (const [, row] of entries) {
          const key = phoneKeyOf(row.phoneNumber);
          const hit = key ? byKey.get(key) : null;
          if (!hit || hit.size > 6) continue; // juda ko‘p o‘quvchida uchraydigan raqam — ishonchsiz
          const id = String(row.id);
          if (!pnflsByParent.has(id)) {
            pnflsByParent.set(id, new Set());
            count('foundByOldStudentPhones');
          }
          for (const pnfl of hit) pnflsByParent.get(id).add(pnfl);
        }
      }
      const allPnfls = [...new Set([...pnflsByParent.values()].flatMap((set) => [...set]))];
      const personByPnfl = new Map();
      for (let i = 0; i < allPnfls.length; i += CHUNK) {
        const [found] = await conn.query(
          `SELECT p.id, p.pnfl, COALESCE(MAX(ps.enabled), 0) AS enabled
             FROM persons p
             JOIN school_memberships m ON m.personId = p.id AND m.type = 'STUDENT'
                  AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))
                  AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
             LEFT JOIN parent_notification_schools ps ON ps.schoolId = m.schoolId
            WHERE p.deletedAt IS NULL AND p.pnfl IN (?)
            GROUP BY p.id, p.pnfl`,
          [allPnfls.slice(i, i + CHUNK)],
        );
        for (const r of found) personByPnfl.set(r.pnfl, { id: Number(r.id), enabled: Number(r.enabled) > 0 });
      }
      const guardiansOf = new Map();
      const personIds = [...new Set([...personByPnfl.values()].map((p) => p.id))];
      for (let i = 0; i < personIds.length; i += CHUNK) {
        const [gs] = await conn.query('SELECT id, personId, relation, phoneKey FROM person_guardians WHERE personId IN (?)', [personIds.slice(i, i + CHUNK)]);
        for (const g of gs) {
          if (!guardiansOf.has(Number(g.personId))) guardiansOf.set(Number(g.personId), []);
          guardiansOf.get(Number(g.personId)).push({ id: Number(g.id), relation: g.relation, phoneKey: g.phoneKey });
        }
      }
      const adds = [];
      const fills = []; // telefoni bo‘sh ota/ona yozuviga raqam yozish: [id, phoneNumber]
      for (const [, row] of entries) {
        const key = phoneKeyOf(row.phoneNumber);
        const pnfls = pnflsByParent.get(String(row.id));
        if (!pnfls) {
          reasonOf.set(row.id, 'NO_OLD_CHILD_LINK');
          continue;
        }
        count('parentsWithOldChildren');
        if (!key) continue;
        for (const pnfl of pnfls) {
          const person = personByPnfl.get(pnfl);
          if (!person) {
            count('childNotInNewSystem');
            problem(row.id, 'CHILD_NOT_IN_NEW_SYSTEM');
            reasonOf.set(row.id, 'CHILD_NOT_IN_NEW_SYSTEM');
            continue;
          }
          const gs = guardiansOf.get(person.id) ?? [];
          if (gs.some((g) => g.phoneKey === key)) {
            count('childAlreadyHasPhone');
            resolved.set(key, (resolved.get(key) ?? false) || person.enabled);
            continue;
          }
          const free = ['MOTHER', 'FATHER'].find((rel) => !gs.some((g) => g.relation === rel));
          if (!free) {
            // Ikkala o‘rin band, lekin birida telefon yo‘q: bo‘sh telefonga ota-ona raqami yoziladi.
            const empty = gs.find((g) => !g.phoneKey && g.id);
            if (empty) {
              count('guardianPhoneFilled');
              empty.phoneKey = key;
              fills.push([empty.id, `+998${key}`]);
              resolved.set(key, (resolved.get(key) ?? false) || person.enabled);
              continue;
            }
            count('guardianSlotsFull');
            problem(row.id, 'GUARDIAN_SLOTS_FULL');
            reasonOf.set(row.id, 'GUARDIAN_SLOTS_FULL');
            const target = gs.find((g) => g.phoneKey)?.phoneKey;
            // Ko‘chirish paytida yaratilgan (yoki hali o‘z raqamida turgan) havolalargina ko‘chiriladi.
            const chat = String(row.chatid);
            const untouched = !existing.has(chat) || existingPhone.get(chat) === phoneKeyOf(row.phoneNumber);
            if (REBIND_FULL && target && untouched) rebinds.push({ row, target, enabled: person.enabled });
            continue;
          }
          count('guardianToAdd');
          gs.push({ relation: free, phoneKey: key });
          guardiansOf.set(person.id, gs);
          adds.push([person.id, free, `+998${key}`]);
          resolved.set(key, (resolved.get(key) ?? false) || person.enabled);
        }
      }
      for (const { row, target, enabled } of rebinds) {
        const key = phoneKeyOf(row.phoneNumber);
        if (resolved.get(key) !== undefined || effectiveKey.has(row.id)) continue; // boshqa yo‘l bilan topilgan
        count('reboundToGuardianPhone');
        effectiveKey.set(row.id, target);
        resolved.set(target, (resolved.get(target) ?? false) || enabled);
        if (APPLY) await conn.query('UPDATE parent_telegram_links SET phoneKey = ? WHERE telegramUserId = ?', [target, String(row.chatid)]);
      }
      if (APPLY) {
        for (const [id, phone] of fills) {
          await conn.query('UPDATE person_guardians SET phoneNumber = ? WHERE id = ? AND phoneKey IS NULL', [phone, id]);
        }
        for (let i = 0; i < adds.length; i += CHUNK) {
          await conn.query('INSERT INTO person_guardians (personId, relation, phoneNumber) VALUES ?', [adds.slice(i, i + CHUNK)]);
        }
      }
    }

    // 5) Farzandlar topiladimi? (ilovadagi childrenOf bilan bir xil shartlar)
    const [kids] = await conn.query(
      `SELECT g.phoneKey,
              COUNT(DISTINCT m.personId) AS students,
              SUM(ps.enabled = 1) AS enabledRows
         FROM person_guardians g
         JOIN school_memberships m ON m.personId = g.personId AND m.type = 'STUDENT'
              AND m.startDate <= DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR))
              AND (m.endDate IS NULL OR m.endDate > DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR)))
         LEFT JOIN parent_notification_schools ps ON ps.schoolId = m.schoolId
        GROUP BY g.phoneKey`,
    );
    const kidInfo = new Map(kids.map((k) => [k.phoneKey, { students: Number(k.students), enabled: Number(k.enabledRows) > 0 }]));
    for (const [, row] of entries) {
      const key = effectiveKey.get(row.id) ?? phoneKeyOf(row.phoneNumber);
      if (!key) {
        const until = legacyDate(row.premiumUntil);
        if (until !== null && until.getTime() > now.getTime()) {
          paidRows.push([row.id, 'NO_PHONE']);
          count('paidParents');
          count('paidWithoutChildren');
          problem(row.id, 'PAID_BUT_NO_CHILD');
        }
        continue;
      }
      const info = kidInfo.get(key);
      const viaOld = resolved.get(key);
      const paidNow = (() => {
        const until = legacyDate(row.premiumUntil);
        return until !== null && until.getTime() > now.getTime();
      })();
      let status = 'OK';
      if (viaOld !== undefined) {
        if (info?.enabled || viaOld) count('withChildren');
        else {
          count('childSchoolNotEnabled');
          problem(row.id, 'SCHOOL_NOTIFICATIONS_DISABLED');
          status = 'SCHOOL_NOTIFICATIONS_DISABLED';
        }
      } else if (!info) {
        count('noChildInNewSystem');
        problem(row.id, 'PHONE_NOT_IN_GUARDIANS');
        status = reasonOf.get(row.id) ?? 'PHONE_NOT_IN_GUARDIANS';
      } else if (!info.enabled) {
        count('childSchoolNotEnabled');
        problem(row.id, 'SCHOOL_NOTIFICATIONS_DISABLED');
        status = 'SCHOOL_NOTIFICATIONS_DISABLED';
      } else count('withChildren');
      if (paidNow) {
        paidRows.push([row.id, status]);
        count('paidParents');
        if (status === 'PHONE_NOT_IN_GUARDIANS' || (status !== 'OK' && status !== 'SCHOOL_NOTIFICATIONS_DISABLED')) {
          count('paidWithoutChildren');
          problem(row.id, 'PAID_BUT_NO_CHILD');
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

  console.log('Natija:');
  for (const [k, v] of Object.entries(report.counts)) console.log(`  ${String(v).padStart(7)}  ${k}`);
  if (paidRows.length) {
    const tally = new Map();
    for (const [, st] of paidRows) tally.set(st, (tally.get(st) ?? 0) + 1);
    console.log('\nTo‘lov qilganlar (amaldagi obuna) holati:');
    for (const [k, v] of [...tally.entries()].sort((x, y) => y[1] - x[1])) console.log(`  ${String(v).padStart(7)}  ${k}`);
  }
  console.log('\nObuna turlari:', JSON.stringify(report.planDistribution));
  console.log('Obuna tugash oylari:', JSON.stringify(report.activeUntilByMonth));

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = path.join(REPORT_DIR, `legacy-parents-${report.mode.toLowerCase()}-${stamp}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
  fs.writeFileSync(`${base}-problems.csv`, ['legacyParentId,code', ...problems.map((p) => p.join(','))].join('\n'), { mode: 0o600 });
  fs.writeFileSync(`${base}-paid.csv`, ['legacyParentId,status', ...paidRows.map((r) => r.join(','))].join('\n'), { mode: 0o600 });
  console.log(`\nHisobot: ${base}.json`);
  console.log(`To‘lov qilganlar holati (shaxsiy ma’lumotsiz): ${base}-paid.csv`);
  console.log(`Muammolar ro‘yxati (shaxsiy ma’lumotsiz): ${base}-problems.csv`);
  console.log(APPLY ? '\nYOZILDI. Tekshirib chiqing.' : '\nBu QURUQ rejim edi: hech narsa yozilmadi. Yozish uchun: --apply --confirm-backup');
  await oldDb.end();
  await newDb.end();
}

main().catch((error) => {
  console.error(`\nXATO: ${error.message}`);
  process.exit(1);
});
