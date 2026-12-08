/**
 * Telegram bildirishnomalari matni (saytdagi qo‘ng‘iroqcha bilan bir xil mazmun).
 * Tillar: uz, ru, en. Qolgan tillar (kk/ky/tg) ruscha yuboriladi.
 */
export type NotifyLang = 'uz' | 'ru' | 'en';
type Payload = Record<string, unknown>;

export function notifyLanguage(code: string | null | undefined): NotifyLang {
  const value = (code ?? '').toLowerCase();
  if (value === 'ru' || value === 'kk' || value === 'ky' || value === 'tg')
    return 'ru';
  if (value === 'en') return 'en';
  return 'uz';
}

/** Telegramda saqlanadigan til: bot foydalanuvchining `language_code` idan. */
export function storedLanguage(code: string | undefined): string {
  const value = (code ?? '').toLowerCase().slice(0, 2);
  return ['uz', 'ru', 'en', 'kk', 'ky', 'tg'].includes(value) ? value : 'uz';
}

/** Faqat satr/son qiymatni matnga aylantiradi (obyekt — bo‘sh). */
function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

export function escapeHtml(value: unknown): string {
  return text(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function date(value: unknown): string {
  const raw = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : raw;
}

const CHECKS: Record<NotifyLang, Record<string, string>> = {
  uz: {
    database: 'Ma’lumotlar bazasi',
    redis: 'Redis (fon vazifalari)',
    queues: 'Fon vazifalari navbati',
    disk: 'Disk joyi',
    push: 'Terminallardan ma’lumot kelishi',
    stats: 'Bosh sahifa statistikasi',
    photos: 'Yuklanmagan rasmlar',
    terminals: 'Terminallar',
    telegram: 'Telegram bot',
    process: 'Server jarayoni',
    server: 'Server yuklamasi',
    face: 'Yuz tanish',
  },
  ru: {
    database: 'База данных',
    redis: 'Redis (фоновые задачи)',
    queues: 'Очередь фоновых задач',
    disk: 'Место на диске',
    push: 'Поступление данных с терминалов',
    stats: 'Статистика дашборда',
    photos: 'Невыгруженные фото',
    terminals: 'Терминалы',
    telegram: 'Telegram-бот',
    process: 'Серверный процесс',
    server: 'Нагрузка сервера',
    face: 'Распознавание лиц',
  },
  en: {
    database: 'Database',
    redis: 'Redis (background jobs)',
    queues: 'Background job queues',
    disk: 'Disk space',
    push: 'Data arriving from terminals',
    stats: 'Dashboard statistics',
    photos: 'Photos not downloaded',
    terminals: 'Terminals',
    telegram: 'Telegram bot',
    process: 'Server process',
    server: 'Server load',
    face: 'Face recognition',
  },
};

const STATUSES: Record<NotifyLang, Record<string, string>> = {
  uz: { ok: 'Normal', warn: 'Diqqat', crit: 'Xavfli' },
  ru: { ok: 'Норма', warn: 'Внимание', crit: 'Опасно' },
  en: { ok: 'Normal', warn: 'Warning', crit: 'Critical' },
};

/** Telegram bot tekshiruvi: ogohlantirish sababi (holat kodi bo‘yicha). */
const REASONS: Record<NotifyLang, Record<string, string>> = {
  uz: {
    noToken: 'Bot kaliti kiritilmagan: xabarlar ketmayapti.',
    noSecret: 'Webhook maxfiy so‘zi sozlanmagan.',
    unreachable: 'Telegramga ulanib bo‘lmadi.',
    noWebhook:
      'Webhook o‘rnatilmagan: «Telegram bot» bo‘limida ulanishni o‘rnating.',
    webhookMismatch: 'Webhook manzili joriy manzildan farq qiladi.',
    webhookError: 'Telegram webhook xato qaytarmoqda.',
    broadcastLate: 'Rejalashtirilgan e’lon vaqti o‘tdi, lekin yuborilmadi.',
    stuck: 'Xabarlar 10 daqiqadan ortiq yuborilmay turibdi.',
    blockedSurge: 'So‘nggi sutkada ko‘p ota-ona botni to‘xtatdi.',
    failed: 'Oxirgi sutkada xabarlar yuborilmadi.',
    backlog: 'Telegramda ishlanmagan yangilanishlar to‘planib qoldi.',
  },
  ru: {
    noToken: 'Не задан ключ бота: сообщения не отправляются.',
    noSecret: 'Не задано секретное слово webhook.',
    unreachable: 'Не удалось подключиться к Telegram.',
    noWebhook:
      'Webhook не установлен: установите подключение в разделе «Telegram-бот».',
    webhookMismatch: 'Адрес webhook отличается от текущего.',
    webhookError: 'Webhook Telegram возвращает ошибку.',
    broadcastLate:
      'Время запланированного объявления прошло, но оно не отправлено.',
    stuck: 'Сообщения не отправляются более 10 минут.',
    blockedSurge: 'За последние сутки многие родители остановили бота.',
    failed: 'За последние сутки есть неотправленные сообщения.',
    backlog: 'В Telegram скопились необработанные обновления.',
  },
  en: {
    noToken: 'The bot token is missing: messages are not being sent.',
    noSecret: 'The webhook secret is not set.',
    unreachable: 'Could not reach Telegram.',
    noWebhook:
      'The webhook is not set: set the connection in the “Telegram bot” section.',
    webhookMismatch: 'The webhook URL differs from the current one.',
    webhookError: 'The Telegram webhook is returning errors.',
    broadcastLate:
      'A scheduled announcement is past its time but was not sent.',
    stuck: 'Messages have been stuck for over 10 minutes.',
    blockedSurge: 'Many parents stopped the bot in the last 24 hours.',
    failed: 'Some messages failed in the last 24 hours.',
    backlog: 'Unprocessed updates have piled up in Telegram.',
  },
};

/** Sayt ichidagi sahifa (mini app shu sahifada ochiladi). */
export function notificationPath(type: string, p: Payload): string {
  switch (type) {
    case 'EXCUSE_SUBMITTED':
      return '/attendance-excuses?status=PENDING';
    case 'EXCUSE_APPROVED':
    case 'EXCUSE_REJECTED':
      return '/homeroom?tab=excuses';
    case 'ABSENT_STREAK':
      return p.forInspector
        ? '/inspector/absentees'
        : `/homeroom?tab=absentees&class=${text(p.classId)}`;
    case 'SYSTEM_ALERT':
    case 'SYSTEM_RECOVERED':
      return '/system/health';
    case 'AUTO_SYNC_STALLED':
      return '/terminals/sync-history?tab=persons';
    case 'EXPORT_READY':
    case 'EXPORT_FAILED':
      return '/attendance/students?exports=1';
    case 'PARENT_FEEDBACK':
      return '/parent-notify?tab=feedback';
    case 'BROADCAST_DONE':
      return '/parent-notify?tab=log';
    case 'PARENT_LINK_REQUEST':
      return '/parent-notify?tab=parents';
    case 'ANNOUNCEMENT':
    case 'ANNOUNCEMENT_REMINDER':
      return typeof p.linkPath === 'string' &&
        p.linkPath.startsWith('/') &&
        !p.linkPath.startsWith('//')
        ? p.linkPath
        : '/';
    default:
      return '/';
  }
}

/** Telegram (HTML) matni. Noma’lum tur uchun `null` — yuborilmaydi. */
export function renderNotification(
  type: string,
  p: Payload,
  lang: NotifyLang,
): string | null {
  const student = escapeHtml(p.student);
  const cls = escapeHtml(p.className ?? '');
  const from = date(p.from);
  const to = date(p.to);
  const days = escapeHtml(p.days);
  const since = date(p.since);

  switch (type) {
    case 'EXCUSE_SUBMITTED': {
      const by = escapeHtml(p.by);
      return {
        uz: `📝 ${by} <b>${student}</b> (${cls}) uchun ariza yubordi: ${from} — ${to}`,
        ru: `📝 ${by} подал(а) заявление для <b>${student}</b> (${cls}): ${from} — ${to}`,
        en: `📝 ${by} submitted an excuse for <b>${student}</b> (${cls}): ${from} — ${to}`,
      }[lang];
    }
    case 'PARENT_LINK_REQUEST': {
      const who = escapeHtml(typeof p.student === 'string' ? p.student : '');
      return {
        uz: `🔐 Ota-ona farzandini rasm orqali ulamoqchi: <b>${who}</b>. Telefon mos kelmadi — tasdiqlang yoki rad eting.`,
        ru: `🔐 Родитель хочет привязать ребёнка по фото: <b>${who}</b>. Телефон не совпал — подтвердите или отклоните.`,
        en: `🔐 A parent wants to link a child by photo: <b>${who}</b>. The phone does not match — approve or reject.`,
      }[lang];
    }
    case 'PARENT_FEEDBACK': {
      const preview = escapeHtml(p.preview ?? '');
      return {
        uz: `💬 Ota-onadan yangi murojaat: «${preview}»`,
        ru: `💬 Новое обращение от родителя: «${preview}»`,
        en: `💬 New message from a parent: “${preview}”`,
      }[lang];
    }
    case 'EXCUSE_APPROVED':
      return {
        uz: `✅ <b>${student}</b> uchun ariza tasdiqlandi (${from} — ${to}).`,
        ru: `✅ Заявление для <b>${student}</b> подтверждено (${from} — ${to}).`,
        en: `✅ The excuse for <b>${student}</b> was approved (${from} — ${to}).`,
      }[lang];
    case 'EXCUSE_REJECTED': {
      const reason = escapeHtml(p.reason ?? '—');
      return {
        uz: `❌ <b>${student}</b> uchun ariza rad etildi. Sabab: ${reason}`,
        ru: `❌ Заявление для <b>${student}</b> отклонено. Причина: ${reason}`,
        en: `❌ The excuse for <b>${student}</b> was rejected. Reason: ${reason}`,
      }[lang];
    }
    case 'ABSENT_STREAK':
      if (p.forInspector) {
        return {
          uz: `⚠️ <b>${student}</b> ketma-ket ${days} kun maktabga kelmadi (${since} dan beri).`,
          ru: `⚠️ <b>${student}</b> не ходит в школу ${days} дн. подряд (с ${since}).`,
          en: `⚠️ <b>${student}</b> has not come to school for ${days} days in a row (since ${since}).`,
        }[lang];
      }
      return {
        uz: `⚠️ <b>${student}</b> (${cls}) ketma-ket ${days} kun kelmadi (${since} dan beri).`,
        ru: `⚠️ <b>${student}</b> (${cls}) не приходит ${days} дн. подряд (с ${since}).`,
        en: `⚠️ <b>${student}</b> (${cls}) has been absent for ${days} days in a row (since ${since}).`,
      }[lang];
    case 'BROADCAST_DONE': {
      const title = escapeHtml(p.title ?? '');
      const sent = escapeHtml(p.sent);
      const failed = Number(p.failed ?? 0);
      const skipped = Number(p.skipped ?? 0);
      const tail = {
        uz: `${failed > 0 ? ` Yetmadi: ${failed}.` : ''}${skipped > 0 ? ` O‘tkazib yuborildi: ${skipped}.` : ''}`,
        ru: `${failed > 0 ? ` Не доставлено: ${failed}.` : ''}${skipped > 0 ? ` Пропущено: ${skipped}.` : ''}`,
        en: `${failed > 0 ? ` Failed: ${failed}.` : ''}${skipped > 0 ? ` Skipped: ${skipped}.` : ''}`,
      }[lang];
      return {
        uz: `📣 E’lon yuborildi: «${title}». Yetkazildi: ${sent}.${tail}`,
        ru: `📣 Объявление отправлено: «${title}». Доставлено: ${sent}.${tail}`,
        en: `📣 Announcement sent: “${title}”. Delivered: ${sent}.${tail}`,
      }[lang];
    }
    case 'SYSTEM_ALERT': {
      const check = escapeHtml(CHECKS[lang][text(p.check)] ?? text(p.check));
      const reasonText =
        p.check === 'telegram' ? REASONS[lang][text(p.state)] : undefined;
      const reason = reasonText ? `\n${escapeHtml(reasonText)}` : '';
      const status = escapeHtml(
        STATUSES[lang][text(p.status)] ?? text(p.status),
      );
      return {
        uz: `🚨 Tizim ogohlantirishi: <b>${check}</b> — ${status}${reason}`,
        ru: `🚨 Предупреждение системы: <b>${check}</b> — ${status}${reason}`,
        en: `🚨 System alert: <b>${check}</b> — ${status}${reason}`,
      }[lang];
    }
    case 'SYSTEM_RECOVERED': {
      const check = escapeHtml(CHECKS[lang][text(p.check)] ?? text(p.check));
      return {
        uz: `🟢 <b>${check}</b> tuzaldi.`,
        ru: `🟢 <b>${check}</b>: восстановлено.`,
        en: `🟢 <b>${check}</b> recovered.`,
      }[lang];
    }
    case 'AUTO_SYNC_STALLED': {
      const terminal = escapeHtml(p.terminal);
      const count = escapeHtml(p.count);
      const hours = escapeHtml(p.hours);
      return {
        uz: `⚠️ <b>${terminal}</b> terminaliga ${count} ta shaxs ${hours} soatdan beri avtomatik yuklanmadi. Terminal holatini tekshiring yoki «Ommaviy yuklash»dan foydalaning.`,
        ru: `⚠️ В терминал <b>${terminal}</b> уже ${hours} ч. не загружены автоматически ${count} чел. Проверьте терминал или воспользуйтесь «Массовой загрузкой».`,
        en: `⚠️ ${count} people have not been uploaded automatically to terminal <b>${terminal}</b> for ${hours} hours. Check the terminal or use “Bulk upload”.`,
      }[lang];
    }
    case 'ANNOUNCEMENT': {
      const title = escapeHtml(p.title);
      const body = escapeHtml(text(p.body).slice(0, 400));
      const sender = escapeHtml(p.sender);
      const due = p.dueDate
        ? {
            uz: `\nMuddat: ${date(p.dueDate)}`,
            ru: `\nСрок: ${date(p.dueDate)}`,
            en: `\nDue: ${date(p.dueDate)}`,
          }[lang]
        : '';
      return `📢 <b>${title}</b>${body ? `\n${body}` : ''}${due}${sender ? `\n— ${sender}` : ''}`;
    }
    case 'ANNOUNCEMENT_REMINDER': {
      const title = escapeHtml(p.title);
      return {
        uz: `⏰ Eslatma: «${title}» topshirig‘i hali bajarilmagan.`,
        ru: `⏰ Напоминание: поручение «${title}» ещё не выполнено.`,
        en: `⏰ Reminder: the task “${title}” is still not done.`,
      }[lang];
    }
    case 'EXPORT_READY': {
      const file = escapeHtml(p.fileName);
      return {
        uz: `📊 Excel fayl tayyor: ${file}`,
        ru: `📊 Excel-файл готов: ${file}`,
        en: `📊 Excel file is ready: ${file}`,
      }[lang];
    }
    case 'EXPORT_FAILED':
      return {
        uz: '📊 Excel eksporti bajarilmadi. Qayta urinib ko‘ring.',
        ru: '📊 Не удалось подготовить Excel. Повторите попытку.',
        en: '📊 Excel export failed. Please try again.',
      }[lang];
    default:
      return null;
  }
}

export const OPEN_LABEL: Record<NotifyLang, string> = {
  uz: '🏫 Kabinetda ochish',
  ru: '🏫 Открыть в кабинете',
  en: '🏫 Open in cabinet',
};
