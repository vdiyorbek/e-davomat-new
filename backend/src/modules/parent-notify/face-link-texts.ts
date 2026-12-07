import type { ParentLanguage } from './parent-texts';

/** Ota-ona farzandini rasm va tug‘ilgan sana orqali ulashi (bot). kk/ky/tg — hozircha ruscha. */
export interface FaceTexts {
  offer: string;
  offerButton: string;
  addButton: string;
  askDate: string;
  badDate: string;
  askPhoto: string;
  notPhoto: string;
  noFace: string;
  manyFaces: string;
  smallFace: string;
  notMatched: string;
  noCandidates: string;
  matched: string;
  father: string;
  mother: string;
  occupied: string;
  pending: string;
  limit: string;
  error: string;
  needPhone: string;
  cancel: string;
  cancelButton: string;
  pickTitle: string;
  pickWarning: string;
  pickNone: string;
  pickedAsk: string;
}

const uz: FaceTexts = {
  offer:
    '🔎 Farzandingiz telefon raqamingiz bo‘yicha topilmadi. Uni <b>rasmi va tug‘ilgan sanasi</b> orqali qo‘shishingiz mumkin.',
  offerButton: '📷 Farzandni rasm bilan qo‘shish',
  addButton: '➕ Farzand qo‘shish (rasm bilan)',
  askDate:
    '📅 Farzandingizning <b>tug‘ilgan sanasini</b> yozing.\nMasalan: <code>15.03.2014</code>',
  badDate:
    'Sana noto‘g‘ri. Iltimos, kun.oy.yil ko‘rinishida yozing, masalan: 15.03.2014',
  askPhoto:
    '📷 Endi farzandingizning <b>aniq rasmini</b> yuboring: yuzi ko‘rinib tursin, rasmda faqat bitta bola bo‘lsin.',
  notPhoto: 'Iltimos, rasm yuboring (matn yoki boshqa fayl emas).',
  noFace:
    'Rasmda yuz topilmadi. Yuzi yaxshi yoritilgan, kameraga qaragan rasm yuboring.',
  manyFaces:
    'Rasmda bir nechta odam bor. Faqat farzandingiz tushgan rasmni yuboring.',
  smallFace: 'Yuz juda kichik. Farzandingizga yaqinroq olingan rasm yuboring.',
  notMatched:
    'Mos o‘quvchi topilmadi. Tug‘ilgan sana to‘g‘riligini va rasm aniqligini tekshirib, qayta urinib ko‘ring. Yordam kerak bo‘lsa, maktabga murojaat qiling.',
  noCandidates:
    'Bu tug‘ilgan sana bo‘yicha o‘quvchi topilmadi. Sanani tekshiring yoki maktabga murojaat qiling.',
  matched:
    '✅ Farzandingiz topildi: <b>{{name}}</b>\n\nSiz farzandingizning kimisiz?',
  father: '👨 Otasi',
  mother: '👩 Onasi',
  pending:
    '⏳ Ma’lumotlaringiz tekshiruvga yuborildi. Administrator tasdiqlagach, farzand profilingizda paydo bo‘ladi va sizga xabar keladi.',
  occupied:
    'Bu o‘quvchi uchun maktabda ota-ona raqami allaqachon boshqa raqam bilan kiritilgan. Iltimos, maktabga murojaat qiling.',
  limit:
    'Urinishlar soni chegaradan oshdi. Ertaga qayta urinib ko‘ring yoki maktabga murojaat qiling.',
  error: 'Hozir tekshirib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.',
  needPhone: 'Avval telefon raqamingizni ulashing: pastdagi tugmani bosing.',
  cancel: 'Bekor qilindi.',
  cancelButton: 'Bekor qilish',
  pickTitle:
    '🔎 Rasm aniq mos kelmadi. Eng o‘xshash o‘quvchilar (o‘xshashlik foizi bilan):\nFarzandingiz bo‘lsa, uni tanlang.',
  pickWarning:
    '⚠️ Faqat <b>o‘z farzandingizni</b> tanlang. Boshqa bolani tanlash maktab tomonidan kuzatiladi va ulanish bekor qilinadi.',
  pickNone: '❌ Hech biri farzandim emas',
  pickedAsk: 'Tanlandi: <b>{{name}}</b>\n\nSiz farzandingizning kimisiz?',
};

const uzCyrl: FaceTexts = {
  offer:
    '🔎 Фарзандингиз телефон рақамингиз бўйича топилмади. Уни <b>расми ва туғилган санаси</b> орқали қўшишингиз мумкин.',
  offerButton: '📷 Фарзандни расм билан қўшиш',
  addButton: '➕ Фарзанд қўшиш (расм билан)',
  askDate:
    '📅 Фарзандингизнинг <b>туғилган санасини</b> ёзинг.\nМасалан: <code>15.03.2014</code>',
  badDate:
    'Сана нотўғри. Илтимос, кун.ой.йил кўринишида ёзинг, масалан: 15.03.2014',
  askPhoto:
    '📷 Енди фарзандингизнинг <b>аниқ расмини</b> юборинг: юзи кўриниб турсин, расмда фақат битта бола бўлсин.',
  notPhoto: 'Илтимос, расм юборинг (матн ёки бошқа файл эмас).',
  noFace:
    'Расмда юз топилмади. Юзи яхши ёритилган, камерага қараган расм юборинг.',
  manyFaces:
    'Расмда бир нечта одам бор. Фақат фарзандингиз тушган расмни юборинг.',
  smallFace: 'Юз жуда кичик. Фарзандингизга яқинроқ олинган расм юборинг.',
  notMatched:
    'Мос ўқувчи топилмади. Туғилган сана тўғрилигини ва расм аниқлигини текшириб, қайта уриниб кўринг. Ёрдам керак бўлса, мактабга мурожаат қилинг.',
  noCandidates:
    'Бу туғилган сана бўйича ўқувчи топилмади. Санани текширинг ёки мактабга мурожаат қилинг.',
  matched:
    '✅ Фарзандингиз топилди: <b>{{name}}</b>\n\nСиз фарзандингизнинг кимисиз?',
  father: '👨 Отаси',
  mother: '👩 Онаси',
  pending:
    '⏳ Маълумотларингиз текширувга юборилди. Администратор тасдиқлагач, фарзанд профилингизда пайдо бўлади ва сизга хабар келади.',
  occupied:
    'Бу ўқувчи учун мактабда ота-она рақами аллақачон бошқа рақам билан киритилган. Илтимос, мактабга мурожаат қилинг.',
  limit:
    'Уринишлар сони чегарадан ошди. Ертага қайта уриниб кўринг ёки мактабга мурожаат қилинг.',
  error: 'Ҳозир текшириб бўлмади. Бироздан кейин қайта уриниб кўринг.',
  needPhone: 'Аввал телефон рақамингизни улашинг: пастдаги тугмани босинг.',
  cancel: 'Бекор қилинди.',
  cancelButton: 'Бекор қилиш',
  pickTitle:
    '🔎 Расм аниқ мос келмади. Енг ўхшаш ўқувчилар (ўхшашлик фоизи билан):\nФарзандингиз бўлса, уни танланг.',
  pickWarning:
    '⚠️ Фақат <b>ўз фарзандингизни</b> танланг. Бошқа болани танлаш мактаб томонидан кузатилади ва уланиш бекор қилинади.',
  pickNone: '❌ Ҳеч бири фарзандим эмас',
  pickedAsk: 'Танланди: <b>{{name}}</b>\n\nСиз фарзандингизнинг кимисиз?',
};

const ru: FaceTexts = {
  offer:
    '🔎 Ваш ребёнок не найден по номеру телефона. Вы можете добавить его по <b>фото и дате рождения</b>.',
  offerButton: '📷 Добавить ребёнка по фото',
  addButton: '➕ Добавить ребёнка (по фото)',
  askDate:
    '📅 Напишите <b>дату рождения</b> ребёнка.\nНапример: <code>15.03.2014</code>',
  badDate: 'Дата неверна. Напишите в формате дд.мм.гггг, например: 15.03.2014',
  askPhoto:
    '📷 Теперь отправьте <b>чёткое фото</b> ребёнка: лицо должно быть видно, на фото только один ребёнок.',
  notPhoto: 'Пожалуйста, отправьте фото (не текст и не другой файл).',
  noFace:
    'На фото не найдено лицо. Отправьте хорошо освещённое фото, где ребёнок смотрит в камеру.',
  manyFaces: 'На фото несколько человек. Отправьте фото только вашего ребёнка.',
  smallFace: 'Лицо слишком маленькое. Отправьте фото, снятое ближе.',
  notMatched:
    'Подходящий ученик не найден. Проверьте дату рождения и чёткость фото и попробуйте снова. Если нужна помощь, обратитесь в школу.',
  noCandidates:
    'По этой дате рождения ученик не найден. Проверьте дату или обратитесь в школу.',
  matched:
    '✅ Ваш ребёнок найден: <b>{{name}}</b>\n\nКем вы приходитесь ребёнку?',
  father: '👨 Отец',
  mother: '👩 Мать',
  pending:
    '⏳ Ваши данные отправлены на проверку. После подтверждения администратором ребёнок появится в вашем профиле, и вам придёт сообщение.',
  occupied:
    'Для этого ученика в школе уже указан другой номер родителя. Пожалуйста, обратитесь в школу.',
  limit: 'Превышено число попыток. Попробуйте завтра или обратитесь в школу.',
  error: 'Сейчас проверить не удалось. Попробуйте чуть позже.',
  needPhone: 'Сначала поделитесь номером телефона: нажмите кнопку внизу.',
  cancel: 'Отменено.',
  cancelButton: 'Отмена',
  pickTitle:
    '🔎 Фото точно не совпало. Самые похожие ученики (с процентом сходства):\nЕсли среди них ваш ребёнок — выберите его.',
  pickWarning:
    '⚠️ Выбирайте только <b>своего ребёнка</b>. Выбор чужого ребёнка отслеживается школой, привязка будет отменена.',
  pickNone: '❌ Никто из них — не мой ребёнок',
  pickedAsk: 'Выбрано: <b>{{name}}</b>\n\nКем вы приходитесь ребёнку?',
};

const en: FaceTexts = {
  offer:
    '🔎 Your child was not found by your phone number. You can add them by <b>photo and date of birth</b>.',
  offerButton: '📷 Add child by photo',
  addButton: '➕ Add a child (by photo)',
  askDate:
    "📅 Write your child's <b>date of birth</b>.\nFor example: <code>15.03.2014</code>",
  badDate:
    'The date is invalid. Please write it as dd.mm.yyyy, for example: 15.03.2014',
  askPhoto:
    '📷 Now send a <b>clear photo</b> of your child: the face must be visible, with only one child in the photo.',
  notPhoto: 'Please send a photo (not text or another file).',
  noFace:
    'No face was found in the photo. Send a well-lit photo where the child looks at the camera.',
  manyFaces:
    'There are several people in the photo. Send a photo of your child only.',
  smallFace: 'The face is too small. Send a photo taken closer.',
  notMatched:
    'No matching student was found. Check the date of birth and photo clarity and try again. If you need help, contact the school.',
  noCandidates:
    'No student was found for this date of birth. Check the date or contact the school.',
  matched:
    '✅ Your child was found: <b>{{name}}</b>\n\nWho are you to the child?',
  father: '👨 Father',
  mother: '👩 Mother',
  pending:
    '⏳ Your details were sent for review. Once an administrator approves, the child will appear in your profile and you will get a message.',
  occupied:
    'A different parent number is already recorded for this student at the school. Please contact the school.',
  limit:
    'The number of attempts was exceeded. Try again tomorrow or contact the school.',
  error: 'Could not check right now. Please try again a little later.',
  needPhone: 'First share your phone number: press the button below.',
  cancel: 'Cancelled.',
  cancelButton: 'Cancel',
  pickTitle:
    '🔎 The photo did not match clearly. The most similar students (with similarity percentage):\nIf your child is among them, choose them.',
  pickWarning:
    "⚠️ Choose only <b>your own child</b>. Choosing someone else's child is monitored by the school and the link will be cancelled.",
  pickNone: '❌ None of them is my child',
  pickedAsk: 'Selected: <b>{{name}}</b>\n\nWho are you to the child?',
};

export const FACE_TEXTS: Record<ParentLanguage, FaceTexts> = {
  uz,
  'uz-Cyrl': uzCyrl,
  ru,
  en,
  kk: ru,
  ky: ru,
  tg: ru,
};
