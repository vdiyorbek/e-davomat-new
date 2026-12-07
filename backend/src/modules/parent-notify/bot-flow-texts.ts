/**
 * Bot oqimi matnlari: rol tanlash, xodim kirishi, xodim sozlamalari. Barcha 7 til.
 * (Ota-onalar xabarlari — parent-texts.ts da.)
 */
import type { ParentLanguage } from './parent-texts';

export interface BotFlowTexts {
  welcome: string;
  roleParent: string;
  roleStaff: string;
  langButton: string;
  staffIntro: string;
  staffIntroNoUrl: string;
  cabinetBtn: string;
  imParent: string;
  retryBtn: string;
  imStaffBtn: string;
  notFoundStaffHint: string;
  /** Telefon xodim hisobida topildi, lekin parolsiz ulanmaydi (admin / bir nechta mos). */
  staffNeedLogin: string;
  homeTitle: string;
  homeParent: string;
  homeStaff: string;
  settingsBtn: string;
  staffSettingsTitle: string;
  staffNotifyLabel: string;
  staffStopped: string;
  helpStaff: string;
  notParentCmd: string;
  linkOk: string;
  linkInvalid: string;
  linkTaken: string;
  linkInactive: string;
  linkThrottled: string;
  /** Rollar: SUPER_ADMIN, REGION_ADMIN, DISTRICT_ADMIN, SCHOOL_ADMIN, MAHALLA_INSPECTOR, TEACHER, STUDENT, USER tartibida. */
  roles: string[];
  /** Buyruqlar tavsifi: start, kabinet, settings, lang, help tartibida. */
  cmds: string[];
}

export const BOT_ROLE_ORDER = [
  'SUPER_ADMIN',
  'REGION_ADMIN',
  'DISTRICT_ADMIN',
  'SCHOOL_ADMIN',
  'MAHALLA_INSPECTOR',
  'TEACHER',
  'STUDENT',
  'USER',
] as const;
export const BOT_CMD_ORDER = [
  'start',
  'kabinet',
  'settings',
  'lang',
  'help',
] as const;

export const BOT_FLOW: Record<ParentLanguage, BotFlowTexts> = {
  uz: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Ota-ona</b> — «Raqamni ulashish» → farzandingiz davomati haqida xabar olasiz.\n\n🏫 <b>Xodim yoki o‘quvchi</b> — «Boshqaruv paneli».',
    roleParent: '👨‍👩‍👧 Ota-onaman',
    roleStaff: '🏫 Xodim / o‘quvchi',
    langButton: '🌐 Til',
    staffIntro:
      '🏫 <b>Boshqaruv paneliga kirish</b>\n\nTugmani bosing — boshqaruv paneli Telegram ichida ochiladi. Birinchi marta login va parolingizni kiriting: Telegram hisobingiz shu hisobga ulanadi, keyingi safar parolsiz kirasiz.\n\nLogin va parolni bilmasangiz, maktab administratoriga murojaat qiling.',
    staffIntroNoUrl:
      '🏫 <b>Boshqaruv paneliga kirish</b>\n\nTelegram ichidagi boshqaruv paneli hali sozlanmagan. Saytga kirib, Profil → «Telegramni ulash» orqali ulang yoki administratorga murojaat qiling.',
    cabinetBtn: '🏫 Boshqaruv paneli',
    imParent: '👨‍👩‍👧 Men ota-onaman',
    retryBtn: '🔄 Qayta urinish',
    imStaffBtn: '🏫 Men xodimman',
    staffNeedLogin:
      '🔐 Bu raqam xodim hisobida topildi. Xavfsizlik uchun boshqaruv paneliga birinchi marta login va parol bilan kiring.',
    notFoundStaffHint: '\n\n🏫 Xodim yoki o‘quvchimisiz? «Boshqaruv paneli».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Ota-ona: {{count}} ta farzand ulangan',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Sozlamalar',
    staffSettingsTitle:
      '⚙️ <b>Boshqaruv paneli bildirishnomalari</b>\nArizalar, topshiriqlar, kelmayotgan o‘quvchilar va tizim ogohlantirishlari Telegramga ham yuboriladi.',
    staffNotifyLabel: '🔔 Telegramga yuborish',
    staffStopped:
      '🔕 Boshqaruv paneli bildirishnomalari Telegramga yuborilmaydi. Qayta yoqish: /settings',
    helpStaff:
      '🏫 <b>Boshqaruv paneli buyruqlari</b>\n/kabinet — boshqaruv panelini ochish\n/settings — bildirishnomalar\n/lang — til',
    notParentCmd:
      'ℹ️ Bu buyruq ota-onalar uchun. Ota-ona sifatida ulanish: /start',
    linkOk:
      '✅ <b>{{name}}</b> ({{role}}) hisobi ulandi.\nBoshqaruv panelini ochish uchun tugmani bosing.',
    linkInvalid:
      '❌ Kod noto‘g‘ri yoki muddati tugagan. Saytda Profil → «Telegramni ulash» orqali yangi kod oling.',
    linkTaken: '❌ Bu Telegram hisobi boshqa foydalanuvchiga ulangan.',
    linkInactive: '❌ Hisob faol emas. Administratorga murojaat qiling.',
    linkThrottled:
      '⏳ Juda ko‘p urinish. 10 daqiqadan keyin qayta urinib ko‘ring.',
    roles: [
      'Bosh administrator',
      'Viloyat administratori',
      'Tuman administratori',
      'Maktab administratori',
      'Uchastkavoy',
      'O‘qituvchi',
      'O‘quvchi',
      'Foydalanuvchi',
    ],
    cmds: ['Boshlash', 'Boshqaruv paneli', 'Sozlamalar', 'Til', 'Yordam'],
  },
  'uz-Cyrl': {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Ота-она</b> — «Рақамни улашиш» → фарзандингиз давомати ҳақида хабар оласиз.\n\n🏫 <b>Ходим ёки ўқувчи</b> — «Бошқарув панели».',
    roleParent: '👨‍👩‍👧 Ота-онаман',
    roleStaff: '🏫 Ходим / ўқувчи',
    langButton: '🌐 Тил',
    staffIntro:
      '🏫 <b>Бошқарув панелига кириш</b>\n\nТугмани босинг — бошқарув панели Telegram ичида очилади. Биринчи марта логин ва паролингизни киритинг: Telegram ҳисобингиз шу ҳисобга уланади, кейинги сафар паролсиз кирасиз.\n\nЛогин ва паролни билмасангиз, мактаб администраторига мурожаат қилинг.',
    staffIntroNoUrl:
      '🏫 <b>Бошқарув панелига кириш</b>\n\nTelegram ичидаги бошқарув панели ҳали созланмаган. Сайтга кириб, Профил → «Telegramни улаш» орқали уланг ёки администраторга мурожаат қилинг.',
    cabinetBtn: '🏫 Бошқарув панели',
    imParent: '👨‍👩‍👧 Мен ота-онаман',
    retryBtn: '🔄 Қайта уриниш',
    imStaffBtn: '🏫 Мен ходимман',
    staffNeedLogin:
      '🔐 Бу рақам ходим ҳисобида топилди. Хавфсизлик учун бошқарув панелига биринчи марта логин ва парол билан киринг.',
    notFoundStaffHint: '\n\n🏫 Ходим ёки ўқувчимисиз? «Бошқарув панели».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Ота-она: {{count}} та фарзанд уланган',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Созламалар',
    staffSettingsTitle:
      '⚙️ <b>Бошқарув панели билдиришномалари</b>\nАризалар, топшириқлар, келмаётган ўқувчилар ва тизим огоҳлантиришлари Telegramга ҳам юборилади.',
    staffNotifyLabel: '🔔 Telegramга юбориш',
    staffStopped:
      '🔕 Бошқарув панели билдиришномалари Telegramга юборилмайди. Қайта ёқиш: /settings',
    helpStaff:
      '🏫 <b>Бошқарув панели буйруқлари</b>\n/kabinet — бошқарув панелини очиш\n/settings — билдиришномалар\n/lang — тил',
    notParentCmd:
      'ℹ️ Бу буйруқ ота-оналар учун. Ота-она сифатида уланиш: /start',
    linkOk:
      '✅ <b>{{name}}</b> ({{role}}) ҳисоби уланди.\nБошқарув панелини очиш учун тугмани босинг.',
    linkInvalid:
      '❌ Код нотўғри ёки муддати тугаган. Сайтда Профил → «Telegramни улаш» орқали янги код олинг.',
    linkTaken: '❌ Бу Telegram ҳисоби бошқа фойдаланувчига уланган.',
    linkInactive: '❌ Ҳисоб фаол эмас. Администраторга мурожаат қилинг.',
    linkThrottled:
      '⏳ Жуда кўп уриниш. 10 дақиқадан кейин қайта уриниб кўринг.',
    roles: [
      'Бош администратор',
      'Вилоят администратори',
      'Туман администратори',
      'Мактаб администратори',
      'Участкавой',
      'Ўқитувчи',
      'Ўқувчи',
      'Фойдаланувчи',
    ],
    cmds: ['Бошлаш', 'Бошқарув панели', 'Созламалар', 'Тил', 'Ёрдам'],
  },
  ru: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Родитель</b> — «Поделиться номером» → вы будете получать уведомления о посещаемости ребёнка.\n\n🏫 <b>Сотрудник или ученик</b> — «Панель управления».',
    roleParent: '👨‍👩‍👧 Я родитель',
    roleStaff: '🏫 Сотрудник / ученик',
    langButton: '🌐 Язык',
    staffIntro:
      '🏫 <b>Вход в панель управления</b>\n\nНажмите кнопку — панель управления откроется внутри Telegram. В первый раз введите логин и пароль: ваш Telegram привяжется к аккаунту, в следующий раз вход без пароля.\n\nЕсли не знаете логин и пароль, обратитесь к администратору школы.',
    staffIntroNoUrl:
      '🏫 <b>Вход в панель управления</b>\n\nПанель управления внутри Telegram ещё не настроена. Войдите на сайт и привяжите Telegram в Профиль → «Привязать Telegram» либо обратитесь к администратору.',
    cabinetBtn: '🏫 Панель управления',
    imParent: '👨‍👩‍👧 Я родитель',
    retryBtn: '🔄 Повторить',
    imStaffBtn: '🏫 Я сотрудник',
    staffNeedLogin:
      '🔐 Этот номер найден в учётной записи сотрудника. В целях безопасности войдите в панель управления в первый раз по логину и паролю.',
    notFoundStaffHint: '\n\n🏫 Вы сотрудник или ученик? «Панель управления».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Родитель: подключено детей — {{count}}',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Настройки',
    staffSettingsTitle:
      '⚙️ <b>Уведомления панели управления</b>\nЗаявления, поручения, непришедшие ученики и системные предупреждения приходят и в Telegram.',
    staffNotifyLabel: '🔔 Присылать в Telegram',
    staffStopped:
      '🔕 Уведомления панели управления больше не приходят в Telegram. Включить снова: /settings',
    helpStaff:
      '🏫 <b>Команды панели управления</b>\n/kabinet — открыть панель управления\n/settings — уведомления\n/lang — язык',
    notParentCmd:
      'ℹ️ Эта команда для родителей. Подключиться как родитель: /start',
    linkOk:
      '✅ Аккаунт <b>{{name}}</b> ({{role}}) подключён.\nНажмите кнопку, чтобы открыть панель управления.',
    linkInvalid:
      '❌ Код неверный или истёк. Получите новый на сайте: Профиль → «Привязать Telegram».',
    linkTaken: '❌ Этот Telegram уже привязан к другому пользователю.',
    linkInactive: '❌ Аккаунт неактивен. Обратитесь к администратору.',
    linkThrottled: '⏳ Слишком много попыток. Повторите через 10 минут.',
    roles: [
      'Главный администратор',
      'Областной администратор',
      'Районный администратор',
      'Администратор школы',
      'Участковый',
      'Учитель',
      'Ученик',
      'Пользователь',
    ],
    cmds: ['Начать', 'Панель управления', 'Настройки', 'Язык', 'Помощь'],
  },
  en: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Parent</b> — «Share my number» → you will get your child’s attendance updates.\n\n🏫 <b>Staff or student</b> — «Dashboard».',
    roleParent: "👨‍👩‍👧 I'm a parent",
    roleStaff: '🏫 Staff / student',
    langButton: '🌐 Language',
    staffIntro:
      "🏫 <b>Sign in to the dashboard</b>\n\nPress the button — the dashboard opens inside Telegram. The first time, enter your login and password: your Telegram links to that account and next time you sign in without a password.\n\nIf you don't know your login and password, ask your school administrator.",
    staffIntroNoUrl:
      '🏫 <b>Sign in to the dashboard</b>\n\nThe dashboard inside Telegram is not set up yet. Sign in on the website and link Telegram under Profile → “Link Telegram”, or contact your administrator.',
    cabinetBtn: '🏫 Dashboard',
    imParent: "👨‍👩‍👧 I'm a parent",
    retryBtn: '🔄 Try again',
    imStaffBtn: "🏫 I'm staff",
    staffNeedLogin:
      '🔐 This number belongs to a staff account. For security, sign in to the dashboard with your login and password the first time.',
    notFoundStaffHint:
      "\n\n💡 This number was found as a staff number. Press “I'm staff” to sign in to the dashboard.",
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Parent: {{count}} child(ren) linked',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Settings',
    staffSettingsTitle:
      '⚙️ <b>Dashboard notifications</b>\nExcuses, tasks, absent students and system alerts are also sent to Telegram.',
    staffNotifyLabel: '🔔 Send to Telegram',
    staffStopped:
      '🔕 Dashboard notifications will no longer be sent to Telegram. Turn back on: /settings',
    helpStaff:
      '🏫 <b>Dashboard commands</b>\n/kabinet — open the dashboard\n/settings — notifications\n/lang — language',
    notParentCmd: 'ℹ️ This command is for parents. To link as a parent: /start',
    linkOk:
      '✅ Account <b>{{name}}</b> ({{role}}) linked.\nPress the button to open the dashboard.',
    linkInvalid:
      '❌ The code is wrong or expired. Get a new one on the website: Profile → “Link Telegram”.',
    linkTaken: '❌ This Telegram account is already linked to another user.',
    linkInactive: '❌ The account is not active. Contact your administrator.',
    linkThrottled: '⏳ Too many attempts. Try again in 10 minutes.',
    roles: [
      'Super administrator',
      'Region administrator',
      'District administrator',
      'School administrator',
      'Neighbourhood inspector',
      'Teacher',
      'Student',
      'User',
    ],
    cmds: ['Start', 'Dashboard', 'Settings', 'Language', 'Help'],
  },
  kk: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Ата-ана</b> — «Нөмірмен бөлісу» → баланың қатысуы туралы хабарландыру аласыз.\n\n🏫 <b>Қызметкер немесе оқушы</b> — «Басқару панелі».',
    roleParent: '👨‍👩‍👧 Мен ата-анамын',
    roleStaff: '🏫 Қызметкер / оқушы',
    langButton: '🌐 Тіл',
    staffIntro:
      '🏫 <b>Басқару панеліне кіру</b>\n\nТүймені басыңыз — басқару панелі Telegram ішінде ашылады. Алғаш рет логин мен құпиясөзді енгізіңіз: Telegram аккаунтыңыз осы есепке байланады, келесі жолы құпиясөзсіз кіресіз.\n\nЛогин мен құпиясөзді білмесеңіз, мектеп әкімшісіне хабарласыңыз.',
    staffIntroNoUrl:
      '🏫 <b>Басқару панеліне кіру</b>\n\nTelegram ішіндегі басқару панелі әлі бапталмаған. Сайтқа кіріп, Профиль → «Telegram-ды байланыстыру» арқылы байланыстырыңыз немесе әкімшіге хабарласыңыз.',
    cabinetBtn: '🏫 Басқару панелі',
    imParent: '👨‍👩‍👧 Мен ата-анамын',
    retryBtn: '🔄 Қайталау',
    imStaffBtn: '🏫 Мен қызметкермін',
    staffNeedLogin:
      '🔐 Бұл нөмір қызметкер тіркелгісінде табылды. Қауіпсіздік үшін басқару панеліне алғаш рет логин және құпиясөзбен кіріңіз.',
    notFoundStaffHint: '\n\n🏫 Қызметкер немесе оқушысыз ба? «Басқару панелі».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Ата-ана: {{count}} бала байланған',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Баптаулар',
    staffSettingsTitle:
      '⚙️ <b>Басқару панелі хабарландырулары</b>\nӨтініштер, тапсырмалар, келмеген оқушылар және жүйе ескертулері Telegram-ға да жіберіледі.',
    staffNotifyLabel: '🔔 Telegram-ға жіберу',
    staffStopped:
      '🔕 Басқару панелі хабарландырулары Telegram-ға жіберілмейді. Қайта қосу: /settings',
    helpStaff:
      '🏫 <b>Басқару панелі пәрмендері</b>\n/kabinet — басқару панелін ашу\n/settings — хабарландырулар\n/lang — тіл',
    notParentCmd:
      'ℹ️ Бұл пәрмен ата-аналарға арналған. Ата-ана ретінде байланысу: /start',
    linkOk:
      '✅ <b>{{name}}</b> ({{role}}) аккаунты байланды.\nБасқару панеліті ашу үшін түймені басыңыз.',
    linkInvalid:
      '❌ Код қате немесе мерзімі өткен. Сайтта Профиль → «Telegram-ды байланыстыру» арқылы жаңа код алыңыз.',
    linkTaken: '❌ Бұл Telegram аккаунты басқа пайдаланушыға байланған.',
    linkInactive: '❌ Аккаунт белсенді емес. Әкімшіге хабарласыңыз.',
    linkThrottled: '⏳ Тым көп әрекет. 10 минуттан кейін қайталап көріңіз.',
    roles: [
      'Бас әкімші',
      'Облыс әкімшісі',
      'Аудан әкімшісі',
      'Мектеп әкімшісі',
      'Учаскелік',
      'Мұғалім',
      'Оқушы',
      'Пайдаланушы',
    ],
    cmds: ['Бастау', 'Басқару панелі', 'Баптаулар', 'Тіл', 'Көмек'],
  },
  ky: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Ата-эне</b> — «Номер менен бөлүшүү» → баланын катышуусу тууралуу билдирме аласыз.\n\n🏫 <b>Кызматкер же окуучу</b> — «Башкаруу панели».',
    roleParent: '👨‍👩‍👧 Мен ата-энемин',
    roleStaff: '🏫 Кызматкер / окуучу',
    langButton: '🌐 Тил',
    staffIntro:
      '🏫 <b>Башкаруу панелине кирүү</b>\n\nБаскычты басыңыз — башкаруу панели Telegram ичинде ачылат. Биринчи жолу логин менен сырсөздү киргизиңиз: Telegram аккаунтуңуз ушул эсепке байланат, кийинки жолу сырсөзсүз киресиз.\n\nЛогин менен сырсөздү билбесеңиз, мектеп администраторуна кайрылыңыз.',
    staffIntroNoUrl:
      "🏫 <b>Башкаруу панелине кирүү</b>\n\nTelegram ичиндеги башкаруу панели азырынча жөндөлгөн эмес. Сайтка кирип, Профиль → «Telegram'ды байланыштыруу» аркылуу байланыштырыңыз же администраторго кайрылыңыз.",
    cabinetBtn: '🏫 Башкаруу панели',
    imParent: '👨‍👩‍👧 Мен ата-энемин',
    retryBtn: '🔄 Кайра аракет',
    imStaffBtn: '🏫 Мен кызматкермин',
    staffNeedLogin:
      '🔐 Бул номер кызматкер аккаунтунда табылды. Коопсуздук үчүн башкаруу панелине биринчи жолу логин жана сырсөз менен кириңиз.',
    notFoundStaffHint: '\n\n🏫 Кызматкер же окуучусузбу? «Башкаруу панели».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Ата-эне: {{count}} бала байланышкан',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Жөндөөлөр',
    staffSettingsTitle:
      "⚙️ <b>Башкаруу панелинин билдирмелери</b>\nАрыздар, тапшырмалар, келбеген окуучулар жана тутум эскертүүлөрү Telegram'га да жөнөтүлөт.",
    staffNotifyLabel: "🔔 Telegram'га жөнөтүү",
    staffStopped:
      "🔕 Башкаруу панелинин билдирмелери Telegram'га жөнөтүлбөйт. Кайра күйгүзүү: /settings",
    helpStaff:
      '🏫 <b>Башкаруу панелинин буйруктары</b>\n/kabinet — башкаруу панелин ачуу\n/settings — билдирмелер\n/lang — тил',
    notParentCmd:
      'ℹ️ Бул буйрук ата-энелер үчүн. Ата-эне катары байланышуу: /start',
    linkOk:
      '✅ <b>{{name}}</b> ({{role}}) аккаунту байланышты.\nБашкаруу панелити ачуу үчүн баскычты басыңыз.',
    linkInvalid:
      "❌ Код туура эмес же мөөнөтү өткөн. Сайттан Профиль → «Telegram'ды байланыштыруу» аркылуу жаңы код алыңыз.",
    linkTaken: '❌ Бул Telegram аккаунту башка колдонуучуга байланышкан.',
    linkInactive: '❌ Аккаунт активдүү эмес. Администраторго кайрылыңыз.',
    linkThrottled: '⏳ Өтө көп аракет. 10 мүнөттөн кийин кайра аракет кылыңыз.',
    roles: [
      'Башкы администратор',
      'Облус администратору',
      'Район администратору',
      'Мектеп администратору',
      'Участкалык',
      'Мугалим',
      'Окуучу',
      'Колдонуучу',
    ],
    cmds: ['Баштоо', 'Башкаруу панели', 'Жөндөөлөр', 'Тил', 'Жардам'],
  },
  tg: {
    welcome:
      '👋 <b>E-davomat</b>\n\n👨‍👩‍👧 <b>Падару модар</b> — «Фиристодани рақам» → дар бораи ҳузури фарзандатон хабар мегиред.\n\n🏫 <b>Корманд ё хонанда</b> — «Панели идора».',
    roleParent: '👨‍👩‍👧 Ман волидам',
    roleStaff: '🏫 Корманд / хонанда',
    langButton: '🌐 Забон',
    staffIntro:
      '🏫 <b>Воридшавӣ ба панели идора</b>\n\nТугмаро пахш кунед — панели идора дар дохили Telegram кушода мешавад. Бори аввал логин ва рамзро ворид кунед: ҳисоби Telegram-и шумо ба ин ҳисоб пайваст мешавад, дафъаи оянда бе рамз медароед.\n\nАгар логин ва рамзро надонед, ба администратори мактаб муроҷиат кунед.',
    staffIntroNoUrl:
      '🏫 <b>Воридшавӣ ба панели идора</b>\n\nПанели идора дар дохили Telegram ҳанӯз танзим нашудааст. Ба сайт ворид шуда, дар Профил → «Пайваст кардани Telegram» пайваст кунед ё ба администратор муроҷиат кунед.',
    cabinetBtn: '🏫 Панели идора',
    imParent: '👨‍👩‍👧 Ман волидам',
    retryBtn: '🔄 Бори дигар',
    imStaffBtn: '🏫 Ман корманд',
    staffNeedLogin:
      '🔐 Ин рақам дар ҳисоби корманд ёфт шуд. Барои амният бори аввал бо логин ва парол ба панели идора ворид шавед.',
    notFoundStaffHint: '\n\n🏫 Корманд ё хонандаед? «Панели идора».',
    homeTitle: '👋 <b>E-davomat</b>',
    homeParent: '👨‍👩‍👧 Волид: {{count}} фарзанд пайваст аст',
    homeStaff: '🏫 {{role}}: <b>{{name}}</b>',
    settingsBtn: '⚙️ Танзимот',
    staffSettingsTitle:
      '⚙️ <b>Огоҳиномаҳои панели идора</b>\nАризаҳо, супоришҳо, хонандагони наомада ва огоҳиҳои система ба Telegram низ фиристода мешаванд.',
    staffNotifyLabel: '🔔 Ба Telegram фиристодан',
    staffStopped:
      '🔕 Огоҳиномаҳои панели идора ба Telegram фиристода намешаванд. Бори дигар фаъол кардан: /settings',
    helpStaff:
      '🏫 <b>Фармонҳои панели идора</b>\n/kabinet — кушодани панели идора\n/settings — огоҳиномаҳо\n/lang — забон',
    notParentCmd:
      'ℹ️ Ин фармон барои волидон аст. Пайваст шудан ҳамчун волид: /start',
    linkOk:
      '✅ Ҳисоби <b>{{name}}</b> ({{role}}) пайваст шуд.\nБарои кушодани панели идора тугмаро пахш кунед.',
    linkInvalid:
      '❌ Рамз нодуруст аст ё мӯҳлаташ гузаштааст. Дар сайт Профил → «Пайваст кардани Telegram» рамзи нав гиред.',
    linkTaken: '❌ Ин ҳисоби Telegram ба корбари дигар пайваст аст.',
    linkInactive: '❌ Ҳисоб фаъол нест. Ба администратор муроҷиат кунед.',
    linkThrottled:
      '⏳ Кӯшишҳо хеле зиёданд. Пас аз 10 дақиқа бори дигар кӯшиш кунед.',
    roles: [
      'Администратори асосӣ',
      'Администратори вилоят',
      'Администратори ноҳия',
      'Администратори мактаб',
      'Участковӣ',
      'Муаллим',
      'Хонанда',
      'Корбар',
    ],
    cmds: ['Оғоз', 'Панели идора', 'Танзимот', 'Забон', 'Кӯмак'],
  },
};
