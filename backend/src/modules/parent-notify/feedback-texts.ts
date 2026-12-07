import type { ParentLanguage } from './parent-texts';

/** Murojaatga javob/holat o‘zgarishi haqida ota-onaga Telegram xabari. kk/ky/tg — hozircha ruscha. */
export interface FeedbackTexts {
  repliedTitle: string;
  yourMessage: string;
  answer: string;
  resolved: string;
  inProgress: string;
  rejected: string;
  open: string;
}

const uz: FeedbackTexts = {
  repliedTitle: '💬 <b>Murojaatingizga javob berildi</b>',
  yourMessage: 'Sizning xabaringiz:',
  answer: '<b>Javob:</b>',
  resolved: '✅ <b>Murojaatingiz hal qilindi</b>',
  inProgress: '⏳ <b>Murojaatingiz ko‘rib chiqilmoqda</b>',
  rejected: 'ℹ️ <b>Murojaatingiz ko‘rib chiqildi</b>',
  open: 'Murojaatlarimni ochish',
};

const uzCyrl: FeedbackTexts = {
  repliedTitle: '💬 <b>Мурожаатингизга жавоб берилди</b>',
  yourMessage: 'Сизнинг хабарингиз:',
  answer: '<b>Жавоб:</b>',
  resolved: '✅ <b>Мурожаатингиз ҳал қилинди</b>',
  inProgress: '⏳ <b>Мурожаатингиз кўриб чиқилмоқда</b>',
  rejected: 'ℹ️ <b>Мурожаатингиз кўриб чиқилди</b>',
  open: 'Мурожаатларимни очиш',
};

const ru: FeedbackTexts = {
  repliedTitle: '💬 <b>На ваше обращение ответили</b>',
  yourMessage: 'Ваше сообщение:',
  answer: '<b>Ответ:</b>',
  resolved: '✅ <b>Ваше обращение решено</b>',
  inProgress: '⏳ <b>Ваше обращение рассматривается</b>',
  rejected: 'ℹ️ <b>Ваше обращение рассмотрено</b>',
  open: 'Открыть мои обращения',
};

const en: FeedbackTexts = {
  repliedTitle: '💬 <b>Your message has been answered</b>',
  yourMessage: 'Your message:',
  answer: '<b>Answer:</b>',
  resolved: '✅ <b>Your request was resolved</b>',
  inProgress: '⏳ <b>Your request is being reviewed</b>',
  rejected: 'ℹ️ <b>Your request was reviewed</b>',
  open: 'Open my requests',
};

export const FEEDBACK_TEXTS: Record<ParentLanguage, FeedbackTexts> = {
  uz,
  'uz-Cyrl': uzCyrl,
  ru,
  en,
  kk: ru,
  ky: ru,
  tg: ru,
};
