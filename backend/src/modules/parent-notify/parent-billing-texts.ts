import type { ParentLanguage } from './parent-texts';

/** Obuna va to‘lov matnlari (Telegram bot). `{{...}}` — qiymat o‘rni. */
export interface BillingTexts {
  statusFree: string;
  statusPaid: string;
  statusOff: string;
  limitReached: string;
  paid: string;
  planMonth: string;
  planYear: string;
  invoiceMonth: string;
  invoiceYear: string;
  invoiceDesc: string;
  notAvailable: string;
  payFailed: string;
  expiring: string;
  limitWarn: string;
  terms: string;
  support: string;
}

export const BILLING_TEXTS: Record<ParentLanguage, BillingTexts> = {
  uz: {
    statusFree:
      '💳 <b>Obuna</b>\n🆓 Bepul tarif: bu oy <b>{{used}} / {{limit}}</b> xabar ishlatildi.\nLimit tugasa «keldi / chiqdi / kelmadi» xabarlari kelgusi oygacha yuborilmaydi.\n\nCheksiz xabar olish uchun obuna tanlang:',
    statusPaid:
      '✅ <b>Obuna faol</b>\n📅 <b>{{until}}</b> gacha cheksiz xabar.\n\nUzaytirish uchun to‘lang — muddat qo‘shiladi:',
    statusOff: 'ℹ️ Hozircha barcha xabarlar bepul.',
    limitReached:
      '⚠️ <b>Bepul {{limit}} ta xabar tugadi</b>\nKelgusi oygacha «keldi / chiqdi / kelmadi» xabarlari yuborilmaydi. Davom etish uchun obuna to‘lang:',
    paid: '✅ <b>To‘lov qabul qilindi!</b>\n📅 Obuna <b>{{until}}</b> gacha amal qiladi. Rahmat!',
    planMonth: '💳 1 oy — {{price}} so‘m',
    planYear: '💳 1 yil — {{price}} so‘m',
    invoiceMonth: 'E-davomat: 1 oy',
    invoiceYear: 'E-davomat: 1 yil',
    invoiceDesc:
      'Farzandingiz davomati haqida cheksiz Telegram xabarlari (keldi, chiqdi, kelmadi).',
    notAvailable: 'ℹ️ To‘lov hozircha yoqilmagan.',
    payFailed: '⚠️ To‘lovni tasdiqlab bo‘lmadi. Qayta urinib ko‘ring',
    expiring:
      '⏳ <b>Obuna tez orada tugaydi</b>\n📅 <b>{{until}}</b> gacha amal qiladi. Hozir uzaytirsangiz, muddat qo‘shiladi va xabarlar uzilmaydi:',
    limitWarn:
      '⚠️ <b>Bepul xabarlar tugab bormoqda</b>\nBu oy <b>{{used}} / {{limit}}</b> xabar ishlatildi. Limit tugasa, «keldi / chiqdi / kelmadi» xabarlari kelgusi oygacha yuborilmaydi. Cheksiz xabar uchun obuna:',
    terms:
      '📄 <b>Xizmat shartlari</b>\n• Xizmat: farzandingiz maktabga kelgani, chiqqani va kelmagani haqida Telegram xabarlari.\n• Bepul tarif: oyiga {{limit}} ta xabar (kalendar oyi).\n• Obuna: 1 oy — {{monthPrice}} so‘m, 1 yil — {{yearPrice}} so‘m. Obuna cheksiz xabar beradi.\n• To‘lov Telegram va Click orqali amalga oshiriladi.\n• Obuna to‘lov qilingan paytdan boshlanadi; muddat tugamasdan to‘lansa, uzaytiriladi.\n\nSavollar: /support',
    support:
      '🛟 <b>Yordam</b>\nTo‘lov va xizmat bo‘yicha savollar: {{contact}}\n\nEslatma: Telegram qo‘llab-quvvatlash xizmati bu xaridlar bo‘yicha yordam bermaydi.',
  },
  'uz-Cyrl': {
    statusFree:
      '💳 <b>Обуна</b>\n🆓 Бепул тариф: бу ой <b>{{used}} / {{limit}}</b> хабар ишлатилди.\nЛимит тугаса «келди / чиқди / келмади» хабарлари кейинги ойгача юборилмайди.\n\nЧексиз хабар олиш учун обуна танланг:',
    statusPaid:
      '✅ <b>Обуна фаол</b>\n📅 <b>{{until}}</b> гача чексиз хабар.\n\nУзайтириш учун тўланг — муддат қўшилади:',
    statusOff: 'ℹ️ Ҳозирча барча хабарлар бепул.',
    limitReached:
      '⚠️ <b>Бепул {{limit}} та хабар тугади</b>\nКейинги ойгача «келди / чиқди / келмади» хабарлари юборилмайди. Давом этиш учун обуна тўланг:',
    paid: '✅ <b>Тўлов қабул қилинди!</b>\n📅 Обуна <b>{{until}}</b> гача амал қилади. Раҳмат!',
    planMonth: '💳 1 ой — {{price}} сўм',
    planYear: '💳 1 йил — {{price}} сўм',
    invoiceMonth: 'E-davomat: 1 ой',
    invoiceYear: 'E-davomat: 1 йил',
    invoiceDesc:
      'Фарзандингиз давомати ҳақида чексиз Telegram хабарлари (келди, чиқди, келмади).',
    notAvailable: 'ℹ️ Тўлов ҳозирча ёқилмаган.',
    payFailed: '⚠️ Тўловни тасдиқлаб бўлмади. Қайта уриниб кўринг',
    expiring:
      '⏳ <b>Обуна тез орада тугайди</b>\n📅 <b>{{until}}</b> гача амал қилади. Ҳозир узайтирсангиз, муддат қўшилади ва хабарлар узилмайди:',
    limitWarn:
      '⚠️ <b>Бепул хабарлар тугаб бормоқда</b>\nБу ой <b>{{used}} / {{limit}}</b> хабар ишлатилди. Лимит тугаса, «келди / чиқди / келмади» хабарлари кейинги ойгача юборилмайди. Чексиз хабар учун обуна:',
    terms:
      '📄 <b>Хизмат шартлари</b>\n• Хизмат: фарзандингиз мактабга келгани, чиққани ва келмагани ҳақида Telegram хабарлари.\n• Бепул тариф: ойига {{limit}} та хабар (календар ойи).\n• Обуна: 1 ой — {{monthPrice}} сўм, 1 йил — {{yearPrice}} сўм. Обуна чексиз хабар беради.\n• Тўлов Telegram ва Click орқали амалга оширилади.\n• Обуна тўлов қилинган пайтдан бошланади; муддат тугамасдан тўланса, узайтирилади.\n\nСаволлар: /support',
    support:
      '🛟 <b>Ёрдам</b>\nТўлов ва хизмат бўйича саволлар: {{contact}}\n\nЭслатма: Telegram қўллаб-қувватлаш хизмати бу харидлар бўйича ёрдам бермайди.',
  },
  ru: {
    statusFree:
      '💳 <b>Подписка</b>\n🆓 Бесплатный тариф: в этом месяце использовано <b>{{used}} / {{limit}}</b> сообщений.\nПосле лимита сообщения «пришёл / ушёл / не пришёл» не отправляются до следующего месяца.\n\nДля безлимита выберите подписку:',
    statusPaid:
      '✅ <b>Подписка активна</b>\n📅 Безлимитные сообщения до <b>{{until}}</b>.\n\nЧтобы продлить, оплатите — срок добавится:',
    statusOff: 'ℹ️ Пока все сообщения бесплатны.',
    limitReached:
      '⚠️ <b>Бесплатные {{limit}} сообщений закончились</b>\nДо следующего месяца сообщения «пришёл / ушёл / не пришёл» не отправляются. Чтобы продолжить, оплатите подписку:',
    paid: '✅ <b>Оплата принята!</b>\n📅 Подписка действует до <b>{{until}}</b>. Спасибо!',
    planMonth: '💳 1 месяц — {{price}} сум',
    planYear: '💳 1 год — {{price}} сум',
    invoiceMonth: 'E-davomat: 1 месяц',
    invoiceYear: 'E-davomat: 1 год',
    invoiceDesc:
      'Безлимитные сообщения в Telegram о посещаемости ребёнка (пришёл, ушёл, не пришёл).',
    notAvailable: 'ℹ️ Оплата пока не включена.',
    payFailed: '⚠️ Не удалось подтвердить оплату. Попробуйте снова',
    expiring:
      '⏳ <b>Подписка скоро закончится</b>\n📅 Действует до <b>{{until}}</b>. Продлите сейчас — срок добавится, и сообщения не прервутся:',
    limitWarn:
      '⚠️ <b>Бесплатные сообщения заканчиваются</b>\nВ этом месяце использовано <b>{{used}} / {{limit}}</b>. После лимита сообщения «пришёл / ушёл / не пришёл» не отправляются до следующего месяца. Для безлимита — подписка:',
    terms:
      '📄 <b>Условия сервиса</b>\n• Сервис: сообщения в Telegram о том, что ребёнок пришёл в школу, ушёл или не пришёл.\n• Бесплатный тариф: {{limit}} сообщений в месяц (календарный месяц).\n• Подписка: 1 месяц — {{monthPrice}} сум, 1 год — {{yearPrice}} сум. Подписка даёт безлимит.\n• Оплата проходит через Telegram и Click.\n• Подписка действует с момента оплаты; при оплате до окончания срока она продлевается.\n\nВопросы: /support',
    support:
      '🛟 <b>Поддержка</b>\nВопросы по оплате и сервису: {{contact}}\n\nВажно: поддержка Telegram не помогает с этими покупками.',
  },
  en: {
    statusFree:
      '💳 <b>Subscription</b>\n🆓 Free plan: <b>{{used}} / {{limit}}</b> messages used this month.\nAfter the limit, “arrived / left / absent” messages pause until next month.\n\nChoose a subscription for unlimited messages:',
    statusPaid:
      '✅ <b>Subscription active</b>\n📅 Unlimited messages until <b>{{until}}</b>.\n\nPay to extend — the time is added:',
    statusOff: 'ℹ️ All messages are free for now.',
    limitReached:
      '⚠️ <b>Your {{limit}} free messages are used up</b>\n“Arrived / left / absent” messages pause until next month. To continue, pay for a subscription:',
    paid: '✅ <b>Payment received!</b>\n📅 Your subscription is valid until <b>{{until}}</b>. Thank you!',
    planMonth: '💳 1 month — {{price}} UZS',
    planYear: '💳 1 year — {{price}} UZS',
    invoiceMonth: 'E-davomat: 1 month',
    invoiceYear: 'E-davomat: 1 year',
    invoiceDesc:
      'Unlimited Telegram messages about your child’s attendance (arrived, left, absent).',
    notAvailable: 'ℹ️ Payments are not enabled yet.',
    payFailed: '⚠️ The payment could not be confirmed. Please try again',
    expiring:
      '⏳ <b>Your subscription ends soon</b>\n📅 Valid until <b>{{until}}</b>. Renew now — the time is added and messages won’t stop:',
    limitWarn:
      '⚠️ <b>Free messages are running out</b>\n<b>{{used}} / {{limit}}</b> used this month. After the limit, “arrived / left / absent” messages pause until next month. For unlimited messages, subscribe:',
    terms:
      '📄 <b>Terms of service</b>\n• Service: Telegram messages when your child arrives at school, leaves or is absent.\n• Free plan: {{limit}} messages per calendar month.\n• Subscription: 1 month — {{monthPrice}} UZS, 1 year — {{yearPrice}} UZS. A subscription removes the limit.\n• Payment is made through Telegram and Click.\n• A subscription starts at the time of payment; paying before it ends extends it.\n\nQuestions: /support',
    support:
      '🛟 <b>Support</b>\nQuestions about payments and the service: {{contact}}\n\nNote: Telegram support does not help with these purchases.',
  },
  kk: {
    statusFree:
      '💳 <b>Жазылым</b>\n🆓 Тегін тариф: осы айда <b>{{used}} / {{limit}}</b> хабар пайдаланылды.\nЛимит біткен соң «келді / шықты / келмеді» хабарлары келесі айға дейін жіберілмейді.\n\nШексіз хабар алу үшін жазылымды таңдаңыз:',
    statusPaid:
      '✅ <b>Жазылым белсенді</b>\n📅 <b>{{until}}</b> дейін шексіз хабар.\n\nҰзарту үшін төлеңіз — мерзім қосылады:',
    statusOff: 'ℹ️ Әзірге барлық хабарлар тегін.',
    limitReached:
      '⚠️ <b>Тегін {{limit}} хабар таусылды</b>\nКелесі айға дейін «келді / шықты / келмеді» хабарлары жіберілмейді. Жалғастыру үшін жазылымды төлеңіз:',
    paid: '✅ <b>Төлем қабылданды!</b>\n📅 Жазылым <b>{{until}}</b> дейін жарамды. Рақмет!',
    planMonth: '💳 1 ай — {{price}} сум',
    planYear: '💳 1 жыл — {{price}} сум',
    invoiceMonth: 'E-davomat: 1 ай',
    invoiceYear: 'E-davomat: 1 жыл',
    invoiceDesc:
      'Баланың қатысуы туралы шексіз Telegram хабарлары (келді, шықты, келмеді).',
    notAvailable: 'ℹ️ Төлем әзірге қосылмаған.',
    payFailed: '⚠️ Төлемді растау мүмкін болмады. Қайталап көріңіз',
    expiring:
      '⏳ <b>Жазылым жақында аяқталады</b>\n📅 <b>{{until}}</b> дейін жарамды. Қазір ұзартсаңыз, мерзім қосылады да, хабарлар үзілмейді:',
    limitWarn:
      '⚠️ <b>Тегін хабарлар таусылып барады</b>\nОсы айда <b>{{used}} / {{limit}}</b> хабар пайдаланылды. Лимит біткен соң «келді / шықты / келмеді» хабарлары келесі айға дейін жіберілмейді. Шексіз хабар үшін жазылым:',
    terms:
      '📄 <b>Қызмет шарттары</b>\n• Қызмет: бала мектепке келгені, шыққаны және келмегені туралы Telegram хабарлары.\n• Тегін тариф: айына {{limit}} хабар (күнтізбелік ай).\n• Жазылым: 1 ай — {{monthPrice}} сум, 1 жыл — {{yearPrice}} сум. Жазылым шексіз хабар береді.\n• Төлем Telegram және Click арқылы жүргізіледі.\n• Жазылым төлем сәтінен басталады; мерзімі біткенше төленсе, ұзартылады.\n\nСұрақтар: /support',
    support:
      '🛟 <b>Қолдау</b>\nТөлем және қызмет бойынша сұрақтар: {{contact}}\n\nЕскерту: Telegram қолдау қызметі бұл сатып алулар бойынша көмектеспейді.',
  },
  ky: {
    statusFree:
      '💳 <b>Жазылуу</b>\n🆓 Акысыз тариф: бул айда <b>{{used}} / {{limit}}</b> билдирүү колдонулду.\nЛимит бүткөндөн кийин «келди / чыкты / келген жок» билдирүүлөрү кийинки айга чейин жөнөтүлбөйт.\n\nЧексиз билдирүү алуу үчүн жазылууну тандаңыз:',
    statusPaid:
      '✅ <b>Жазылуу активдүү</b>\n📅 <b>{{until}}</b> чейин чексиз билдирүү.\n\nУзартуу үчүн төлөңүз — мөөнөт кошулат:',
    statusOff: 'ℹ️ Азырынча бардык билдирүүлөр акысыз.',
    limitReached:
      '⚠️ <b>Акысыз {{limit}} билдирүү түгөндү</b>\nКийинки айга чейин «келди / чыкты / келген жок» билдирүүлөрү жөнөтүлбөйт. Улантуу үчүн жазылууну төлөңүз:',
    paid: '✅ <b>Төлөм кабыл алынды!</b>\n📅 Жазылуу <b>{{until}}</b> чейин жарактуу. Рахмат!',
    planMonth: '💳 1 ай — {{price}} сом',
    planYear: '💳 1 жыл — {{price}} сом',
    invoiceMonth: 'E-davomat: 1 ай',
    invoiceYear: 'E-davomat: 1 жыл',
    invoiceDesc:
      'Баланын катышуусу тууралуу чексиз Telegram билдирүүлөрү (келди, чыкты, келген жок).',
    notAvailable: 'ℹ️ Төлөм азырынча жандырылган эмес.',
    payFailed: '⚠️ Төлөмдү ырастоо мүмкүн болбоду. Кайра аракет кылыңыз',
    expiring:
      '⏳ <b>Жазылуу жакында бүтөт</b>\n📅 <b>{{until}}</b> чейин жарактуу. Азыр узартсаңыз, мөөнөт кошулуп, билдирүүлөр үзүлбөйт:',
    limitWarn:
      '⚠️ <b>Акысыз билдирүүлөр түгөнүп баратат</b>\nБул айда <b>{{used}} / {{limit}}</b> билдирүү колдонулду. Лимит бүткөндөн кийин «келди / чыкты / келген жок» билдирүүлөрү кийинки айга чейин жөнөтүлбөйт. Чексиз билдирүү үчүн жазылуу:',
    terms:
      '📄 <b>Кызмат шарттары</b>\n• Кызмат: бала мектепке келгени, чыкканы жана келбегени тууралуу Telegram билдирүүлөрү.\n• Акысыз тариф: айына {{limit}} билдирүү (календардык ай).\n• Жазылуу: 1 ай — {{monthPrice}} сом, 1 жыл — {{yearPrice}} сом. Жазылуу чексиз билдирүү берет.\n• Төлөм Telegram жана Click аркылуу жүргүзүлөт.\n• Жазылуу төлөм учурунан башталат; мөөнөт бүтө электе төлөнсө, узартылат.\n\nСуроолор: /support',
    support:
      '🛟 <b>Колдоо</b>\nТөлөм жана кызмат боюнча суроолор: {{contact}}\n\nЭскертүү: Telegram колдоо кызматы бул сатып алуулар боюнча жардам бербейт.',
  },
  tg: {
    statusFree:
      '💳 <b>Обуна</b>\n🆓 Тарифи ройгон: дар ин моҳ <b>{{used}} / {{limit}}</b> паём истифода шуд.\nПас аз тамом шудани лимит паёмҳои «омад / баромад / наомад» то моҳи оянда фиристода намешаванд.\n\nБарои паёми бемаҳдуд обунаро интихоб кунед:',
    statusPaid:
      '✅ <b>Обуна фаъол аст</b>\n📅 То <b>{{until}}</b> паёми бемаҳдуд.\n\nБарои дароз кардан пардохт кунед — мӯҳлат илова мешавад:',
    statusOff: 'ℹ️ Ҳоло ҳамаи паёмҳо ройгонанд.',
    limitReached:
      '⚠️ <b>{{limit}} паёми ройгон тамом шуд</b>\nТо моҳи оянда паёмҳои «омад / баромад / наомад» фиристода намешаванд. Барои идома додан обунаро пардохт кунед:',
    paid: '✅ <b>Пардохт қабул шуд!</b>\n📅 Обуна то <b>{{until}}</b> амал мекунад. Ташаккур!',
    planMonth: '💳 1 моҳ — {{price}} сӯм',
    planYear: '💳 1 сол — {{price}} сӯм',
    invoiceMonth: 'E-davomat: 1 моҳ',
    invoiceYear: 'E-davomat: 1 сол',
    invoiceDesc:
      'Паёмҳои бемаҳдуди Telegram дар бораи ҳозиршавии фарзанд (омад, баромад, наомад).',
    notAvailable: 'ℹ️ Пардохт ҳоло фаъол нашудааст.',
    payFailed:
      '⚠️ Пардохтро тасдиқ кардан мумкин нашуд. Бори дигар кӯшиш кунед',
    expiring:
      '⏳ <b>Обуна ба зудӣ тамом мешавад</b>\n📅 То <b>{{until}}</b> амал мекунад. Ҳозир дароз кунед — мӯҳлат илова мешавад ва паёмҳо қатъ намешаванд:',
    limitWarn:
      '⚠️ <b>Паёмҳои ройгон ба охир мерасанд</b>\nДар ин моҳ <b>{{used}} / {{limit}}</b> паём истифода шуд. Пас аз лимит паёмҳои «омад / баромад / наомад» то моҳи оянда фиристода намешаванд. Барои паёми бемаҳдуд обуна гиред:',
    terms:
      '📄 <b>Шартҳои хизмат</b>\n• Хизмат: паёмҳои Telegram дар бораи омадан, баромадан ва наомадани фарзанд ба мактаб.\n• Тарифи ройгон: {{limit}} паём дар як моҳи тақвимӣ.\n• Обуна: 1 моҳ — {{monthPrice}} сӯм, 1 сол — {{yearPrice}} сӯм. Обуна лимитро бекор мекунад.\n• Пардохт тавассути Telegram ва Click анҷом меёбад.\n• Обуна аз лаҳзаи пардохт оғоз мешавад; агар пеш аз тамом шудани мӯҳлат пардохт шавад, дароз карда мешавад.\n\nСаволҳо: /support',
    support:
      '🛟 <b>Дастгирӣ</b>\nСаволҳо дар бораи пардохт ва хизмат: {{contact}}\n\nЭзоҳ: дастгирии Telegram дар ин харидҳо кӯмак намекунад.',
  },
};
