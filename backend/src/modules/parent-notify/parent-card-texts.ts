import type { ParentLanguage } from './parent-texts';

/** Davomat kartochkasi (rasm) yozuvlari. Mini App tarjimalari bilan bir xil. */
export interface CardTexts {
  title: string;
  monthPercent: string;
  present: string;
  absent: string;
  excused: string;
  dayOff: string;
  anomaly: string;
  late: string;
  early: string;
}

export const CARD_TEXTS: Record<ParentLanguage, CardTexts> = {
  uz: {
    title: 'Davomat',
    monthPercent: 'Oylik davomat',
    present: 'Keldi',
    absent: 'Kelmadi',
    excused: 'Sababli',
    dayOff: 'Dam olish kuni',
    anomaly: 'Tekshiriladi',
    late: 'Kechikdi',
    early: 'Erta chiqdi',
  },
  'uz-Cyrl': {
    title: 'Давомат',
    monthPercent: 'Ойлик давомат',
    present: 'Келди',
    absent: 'Келмади',
    excused: 'Сабабли',
    dayOff: 'Дам олиш куни',
    anomaly: 'Текширилади',
    late: 'Кечикди',
    early: 'Эрта чиқди',
  },
  ru: {
    title: 'Посещаемость',
    monthPercent: 'Посещаемость за месяц',
    present: 'Пришёл',
    absent: 'Не пришёл',
    excused: 'По причине',
    dayOff: 'Выходной',
    anomaly: 'Проверяется',
    late: 'Опоздание',
    early: 'Ушёл раньше',
  },
  en: {
    title: 'Attendance',
    monthPercent: 'Monthly attendance',
    present: 'Arrived',
    absent: 'Absent',
    excused: 'Excused',
    dayOff: 'Day off',
    anomaly: 'Under review',
    late: 'Late',
    early: 'Left early',
  },
  kk: {
    title: 'Қатысу',
    monthPercent: 'Айлық қатысу',
    present: 'Келді',
    absent: 'Келмеді',
    excused: 'Дәлелді',
    dayOff: 'Демалыс күні',
    anomaly: 'Тексерілуде',
    late: 'Кешікті',
    early: 'Ерте шықты',
  },
  ky: {
    title: 'Катышуу',
    monthPercent: 'Айлык катышуу',
    present: 'Келди',
    absent: 'Келген жок',
    excused: 'Себептүү',
    dayOff: 'Дем алыш күнү',
    anomaly: 'Текшерилүүдө',
    late: 'Кечикти',
    early: 'Эрте чыкты',
  },
  tg: {
    title: 'Ҳозиршавӣ',
    monthPercent: 'Ҳозиршавии моҳона',
    present: 'Омад',
    absent: 'Наомад',
    excused: 'Бо сабаб',
    dayOff: 'Рӯзи истироҳат',
    anomaly: 'Санҷида мешавад',
    late: 'Дер кард',
    early: 'Барвақт баромад',
  },
};
