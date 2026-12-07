#!/usr/bin/env node
/**
 * Jonli ruxsatlar tekshiruvi: ishlayotgan API ga turli rollar bilan kirib, ruxsat va ma’lumot doirasini
 * (viloyat/tuman/maktab) tekshiradi. Faqat O‘QISH so‘rovlari va rad etilishi kerak bo‘lgan urinishlar
 * yuboriladi (hech narsa o‘zgartirilmaydi).
 *
 * Ishlatish (sinov/staging serverida, har rol uchun bittadan foydalanuvchi kerak):
 *   BASE_URL=http://localhost:3000/api ORIGIN=http://localhost:5173 \
 *   PERM_USERS='super=super.admin:Parol1;region=region.admin:Parol2;district=district.admin:Parol3;school=school.admin:Parol4;teacher=sinf.rahbari:Parol5;inspector=uchastkavoy:Parol6' \
 *   PERM_DATE=2026-11-16 node scripts/permissions-live.mjs
 *
 * Rollar nomlari: super, region, district, school (majburiy), teacher, inspector (ixtiyoriy).
 * Mavjud bo‘lmagan rol o‘tkazib yuboriladi. Xato bo‘lsa chiqish kodi 1.
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:3000/api';
const ORIGIN = process.env.ORIGIN ?? 'http://localhost:5173';
const DATE = process.env.PERM_DATE ?? new Date().toISOString().slice(0, 10);
const CREDS = Object.fromEntries(
  (process.env.PERM_USERS ?? '')
    .split(';')
    .filter(Boolean)
    .map((item) => {
      const [role, rest] = item.split('=');
      const [login, ...password] = rest.split(':');
      return [role.trim(), { login, password: password.join(':') }];
    }),
);

if (!CREDS.super || !CREDS.region || !CREDS.district || !CREDS.school) {
  console.error('PERM_USERS da kamida super, region, district, school bo‘lishi kerak (qo‘llanma — fayl boshida).');
  process.exit(2);
}

const sessions = {};
let failures = 0;
let total = 0;

async function call(role, method, path, body) {
  const headers = { origin: ORIGIN, 'content-type': 'application/json' };
  if (sessions[role]) headers.authorization = `Bearer ${sessions[role].token}`;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('json')) data = await response.json().catch(() => null);
  return { status: response.status, data };
}

function check(name, ok, detail = '') {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : ' FAIL'}  ${name}${ok ? '' : `  → ${detail}`}`);
}

async function login(role) {
  const { login: user, password } = CREDS[role];
  let result = await call(null, 'POST', '/auth/login', { login: user, password });
  // Kirish so‘rovlari daqiqasiga 5 tagacha cheklangan: kutib, qayta uriniladi.
  for (let attempt = 0; result.status === 429 && attempt < 3; attempt++) {
    console.log(`  ... kirish cheklovi, 65 soniya kutilmoqda (${role})`);
    await new Promise((resolve) => setTimeout(resolve, 65_000));
    result = await call(null, 'POST', '/auth/login', { login: user, password });
  }
  if (result.status !== 200) {
    console.error(`${role}: kirib bo‘lmadi (${result.status}) — login/parolni tekshiring`);
    process.exit(2);
  }
  sessions[role] = { token: result.data.accessToken };
  const me = await call(role, 'GET', '/me');
  sessions[role].me = me.data;
}

const roles = Object.keys(CREDS);
for (const role of roles) await login(role);

const adminRoles = ['super', 'region', 'district', 'school'];
const nonAdmin = roles.filter((role) => !adminRoles.includes(role));

console.log('\n1) Rol darvozasi (kim qaysi sahifaga kira oladi)');
const gate = [
  // [yo‘l, ruxsat etilgan rollar]
  ['/users', adminRoles],
  ['/users/stats', adminRoles],
  ['/export-jobs', adminRoles],
  ['/daily-attendance/students?date=' + DATE, adminRoles],
  ['/system-settings', ['super']],
  ['/audit-logs', ['super']],
  ['/parent-notify/status', ['super']],
  ['/parent-notify/diagnose/student?pnfl=00000000000000', ['super']],
];
for (const [path, allowed] of gate) {
  for (const role of roles) {
    const { status } = await call(role, 'GET', path);
    const shouldPass = allowed.includes(role);
    const passed = shouldPass ? status !== 401 && status !== 403 : status === 403;
    check(`${role.padEnd(9)} GET ${path.split('?')[0]} → ${status} (${shouldPass ? 'ruxsat' : 'rad'})`, passed, `kutilgan: ${shouldPass ? '2xx/4xx(handler)' : '403'}`);
  }
}
for (const role of roles.filter((r) => r !== 'super')) {
  const { status } = await call(role, 'POST', '/users/bulk', { action: 'block', ids: [1] });
  check(`${role.padEnd(9)} POST /users/bulk → ${status} (faqat bosh admin)`, status === 403, 'kutilgan 403');
}

console.log('\n2) Ma’lumot doirasi (faqat o‘z hududi/maktabi)');
const scopeOf = (role) => sessions[role].me;
const attendance = async (role, extra = '') => {
  const { status, data } = await call(role, 'GET', `/daily-attendance/students?date=${DATE}&limit=100${extra}`);
  return { status, rows: data?.data ?? [] };
};

for (const [role, field, key] of [
  ['region', 'regionId', 'regionId'],
  ['district', 'districtId', 'districtId'],
  ['school', 'schoolId', 'schoolId'],
]) {
  const own = scopeOf(role)[key];
  const { status, rows } = await attendance(role);
  const foreign = rows.filter((row) => row[field] !== own);
  check(`${role.padEnd(9)} davomat: ${rows.length} qator, begona ${field}: ${foreign.length}`, status === 200 && foreign.length === 0, `status ${status}, begona qatorlar bor`);
}

// Boshqa maktabni so‘rash: maktab admini begona maktab ID sini yuborsa, qator qaytmasligi kerak.
const everything = await attendance('super');
const schoolMe = scopeOf('school').schoolId;
const otherSchool = everything.rows.find((row) => row.schoolId !== schoolMe)?.schoolId;
if (otherSchool) {
  const { status, rows } = await attendance('school', `&schoolId=${otherSchool}`);
  check(`school    begona maktab (${otherSchool}) so‘ralganda qator qaytmaydi`, status === 403 || rows.length === 0, `${rows.length} qator qaytdi`);
} else console.log('  --   begona maktab ma’lumoti yo‘q — o‘tkazib yuborildi');

const districtMe = scopeOf('district').districtId;
const otherDistrict = everything.rows.find((row) => row.districtId !== districtMe)?.districtId;
if (otherDistrict) {
  const { status, rows } = await attendance('district', `&districtId=${otherDistrict}`);
  check(`district  begona tuman (${otherDistrict}) so‘ralganda qator qaytmaydi`, status === 403 || rows.length === 0, `${rows.length} qator qaytdi`);
}

const regionMe = scopeOf('region').regionId;
const otherRegion = everything.rows.find((row) => row.regionId !== regionMe)?.regionId;
if (otherRegion) {
  const { status, rows } = await attendance('region', `&regionId=${otherRegion}`);
  check(`region    begona viloyat (${otherRegion}) so‘ralganda qator qaytmaydi`, status === 403 || rows.length === 0, `${rows.length} qator qaytdi`);
}

for (const [role, key, field] of [
  ['region', 'regionId', 'region'],
  ['district', 'districtId', 'district'],
  ['school', 'schoolId', 'school'],
]) {
  const { status, data } = await call(role, 'GET', '/users?limit=100');
  const own = scopeOf(role)[key];
  const items = data?.data ?? [];
  const leak = items.filter((item) => {
    const place = item[field];
    return place && place.id !== own && !(field === 'region' && item.scope?.regionId === own);
  });
  check(`${role.padEnd(9)} /users: ${items.length} ta, begona ${field}: ${leak.length}`, status === 200 && leak.length === 0, `${leak.length} ta begona hisob`);
}

console.log('\n3) Egalik (boshqa birovning eksporti va sessiyalari)');
const created = await call('region', 'POST', '/export-jobs', { kind: 'ROWS', membershipType: 'STUDENT', query: { date: DATE } });
if (created.status === 201 || created.status === 200) {
  const id = created.data.job.id;
  for (const role of ['district', 'school']) {
    const download = await call(role, 'GET', `/export-jobs/${id}/download`);
    check(`${role.padEnd(9)} boshqaning eksportini yuklay olmaydi → ${download.status}`, download.status === 403 || download.status === 404, 'kutilgan 403/404');
    const remove = await call(role, 'DELETE', `/export-jobs/${id}`);
    check(`${role.padEnd(9)} boshqaning eksportini o‘chira olmaydi → ${remove.status}`, remove.status === 403 || remove.status === 404, 'kutilgan 403/404');
  }
  await call('region', 'DELETE', `/export-jobs/${id}`); // tozalash
} else console.log(`  --   eksport yaratilmadi (${created.status}) — o‘tkazib yuborildi`);

const regionId = scopeOf('region').id;
for (const role of ['district', 'school', ...nonAdmin]) {
  const { status } = await call(role, 'GET', `/users/${regionId}/sessions`);
  check(`${role.padEnd(9)} boshqa foydalanuvchi sessiyalarini ko‘ra olmaydi → ${status}`, status === 403, 'kutilgan 403');
}
const own = await call('school', 'GET', '/me/sessions');
check(`school    o‘z sessiyalarini ko‘radi → ${own.status}`, own.status === 200 && (own.data?.items?.length ?? 0) >= 1, 'o‘z sessiyasi ko‘rinmadi');

console.log(`\nNatija: ${total - failures}/${total} o‘tdi${failures ? `, ${failures} ta XATO` : ''}`);
process.exit(failures ? 1 : 0);
