import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { RedisService } from '../../redis/redis.service';
import { CARD_TEXTS } from './parent-card-texts';
import { TelegramLinkService } from '../auth/telegram-link.service';
import { BOT_FLOW, BOT_ROLE_ORDER } from './bot-flow-texts';
import { FaceMatchService } from './face-match.service';
import type { FaceCandidate, FaceMatchResult } from './face-match.service';
import { FACE_TEXTS } from './face-link-texts';
import { ParentBillingService } from './parent-billing.service';
import { ParentCardService } from './parent-card.service';
import {
  ParentNotifyService,
  phoneKeyOf,
  tashkentParts,
} from './parent-notify.service';
import type { ParentLink } from './telegram-init-data.guard';
import {
  escapeHtml,
  fill,
  isParentLanguage,
  LANGUAGE_NAMES,
  niceName,
  PARENT_LANGUAGES,
  TEXTS,
  type ParentLanguage,
} from './parent-texts';
import { str } from './str';
import { TelegramApiService, telegramConfig } from './telegram-api.service';

type Row = Record<string, unknown>;
type StaffProfile = NonNullable<
  Awaited<ReturnType<TelegramLinkService['staffProfile']>>
>;

interface TgUser {
  id: number;
  username?: string;
  language_code?: string;
}
interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
  photo?: { file_id: string; file_size?: number }[];
  document?: { file_id: string; mime_type?: string; file_size?: number };
}
interface TgCallback {
  id: string;
  from: TgUser;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}
export interface TgUpdate {
  message?: TgMessage;
  callback_query?: TgCallback;
  my_chat_member?: {
    chat: { id: number };
    from: TgUser;
    new_chat_member: { status: string };
  };
}

interface FaceState {
  step: 'date' | 'photo' | 'pick' | 'relation';
  /** Ota-ona nomzodlar ro‘yxatidan o‘zi tanlagan (nazorat uchun alohida belgilanadi). */
  picked?: boolean;
  /** «pick» bosqichi: ota-onaga ko‘rsatilgan nomzodlar (faqat shular tanlanishi mumkin). */
  candidates?: FaceCandidate[];
  phoneKey: string;
  date?: string;
  personId?: number;
}

const PREFS = [
  { key: 'arrival', column: 'notifyArrival' },
  { key: 'leave', column: 'notifyLeave' },
  { key: 'absent', column: 'notifyAbsent' },
  { key: 'excuse', column: 'notifyExcuse' },
  { key: 'news', column: 'notifyNews' },
] as const;

/** Telegram bot: tilni tanlash, telefon raqamini ulash, sozlamalar. Barcha xatolar ichkarida ushlanadi. */
@Injectable()
export class ParentBotService {
  private readonly logger = new Logger(ParentBotService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly telegram: TelegramApiService,
    private readonly parents: ParentNotifyService,
    private readonly cards: ParentCardService,
    private readonly redis: RedisService,
    private readonly billing: ParentBillingService,
    private readonly staffLinks: TelegramLinkService,
    private readonly face: FaceMatchService,
  ) {}

  private shiftMonth(month: string, delta: number): string {
    const [y = '2026', m = '1'] = month.split('-');
    const date = new Date(Date.UTC(Number(y), Number(m) - 1 + delta, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  /** Davomat kartochkasi (rasm): farzand va oy bo‘yicha, ostida oldingi/keyingi oy tugmalari. */
  private async sendCard(
    chatId: number,
    link: Row,
    language: ParentLanguage,
    personId: number,
    month?: string,
  ): Promise<void> {
    const t = TEXTS[language];
    // Rasm chizish og‘ir: bir ota-onaga 4 soniyada bittadan.
    const free = await this.redis
      .getClient()
      .set(`edavomat:parent:card:${Number(link.id)}`, '1', 'EX', 4, 'NX');
    if (free !== 'OK') {
      await this.telegram.sendMessage(chatId, t.tooFast);
      return;
    }
    try {
      const today = tashkentParts(new Date()).date;
      const card = await this.cards.render(
        link as unknown as ParentLink,
        personId,
        month,
        language,
        today,
      );
      const percent = card.percent === null ? '—' : `${card.percent}%`;
      const caption = `📊 <b>${escapeHtml(card.name)}</b>\n📅 ${escapeHtml(card.monthLabel)} · ${escapeHtml(CARD_TEXTS[language].monthPercent)}: <b>${percent}</b>`;
      const nav = [
        {
          text: t.prevMonth,
          callback_data: `card:${personId}:${this.shiftMonth(card.month, -1)}`,
        },
      ];
      if (card.month < today.slice(0, 7)) {
        nav.push({
          text: t.nextMonth,
          callback_data: `card:${personId}:${this.shiftMonth(card.month, 1)}`,
        });
      }
      const app = this.appButton(language);
      await this.telegram.sendPhoto(
        chatId,
        card.png,
        caption,
        {
          reply_markup: {
            inline_keyboard: [nav, ...(app?.inline_keyboard ?? [])],
          },
        },
        'image/png',
      );
    } catch (error) {
      this.logger.warn(`Davomat kartochkasi: ${(error as Error).message}`);
      await this.telegram
        .sendMessage(chatId, t.notFound)
        .catch(() => undefined);
    }
  }

  async handle(update: TgUpdate): Promise<void> {
    try {
      if (update.my_chat_member) {
        const blocked = ['kicked', 'left'].includes(
          update.my_chat_member.new_chat_member.status,
        );
        await this.dataSource.query(
          `UPDATE parent_telegram_links SET blockedAt = ${blocked ? 'UTC_TIMESTAMP(3)' : 'NULL'} WHERE telegramUserId = ?`,
          [update.my_chat_member.from.id],
        );
        return;
      }
      if (update.callback_query)
        return await this.onCallback(update.callback_query);
      if (update.message) return await this.onMessage(update.message);
    } catch (error) {
      this.logger.warn(`Bot update xatosi: ${(error as Error).message}`);
    }
  }

  private async link(userId: number): Promise<Row | null> {
    const [row]: Row[] = await this.dataSource.query(
      'SELECT * FROM parent_telegram_links WHERE telegramUserId = ?',
      [userId],
    );
    // Botga yozgan odam xabarni qabul qila oladi: «bloklangan» belgisi (masalan, eski tizimdan
    // ko‘chirilgan) olib tashlanadi.
    if (row?.blockedAt) {
      await this.dataSource
        .query(
          'UPDATE parent_telegram_links SET blockedAt = NULL WHERE telegramUserId = ?',
          [userId],
        )
        .catch(() => undefined);
      row.blockedAt = null;
    }
    return row ?? null;
  }

  private languageOf(link: Row | null, user?: TgUser): ParentLanguage {
    if (link && isParentLanguage(link.language)) return link.language;
    const code = (user?.language_code ?? '').toLowerCase();
    if (code.startsWith('ru')) return 'ru';
    if (code.startsWith('en')) return 'en';
    if (code.startsWith('kk')) return 'kk';
    if (code.startsWith('ky')) return 'ky';
    if (code.startsWith('tg')) return 'tg';
    return 'uz';
  }

  private languageKeyboard() {
    const buttons = PARENT_LANGUAGES.map((code) => ({
      text: LANGUAGE_NAMES[code],
      callback_data: `lang:${code}`,
    }));
    const rows: (typeof buttons)[] = [];
    for (let i = 0; i < buttons.length; i += 2)
      rows.push(buttons.slice(i, i + 2));
    return { inline_keyboard: rows };
  }

  private async sendLanguagePicker(chatId: number): Promise<void> {
    await this.telegram.sendMessage(
      chatId,
      '🌐 Tilni tanlang · Выберите язык · Choose language · Тілді таңдаңыз · Тилди тандаңыз · Забонро интихоб кунед',
      { reply_markup: this.languageKeyboard() },
    );
  }

  private appButton(language: ParentLanguage) {
    const { publicUrl } = telegramConfig();
    if (!publicUrl.startsWith('https://')) return undefined;
    return {
      inline_keyboard: [
        [
          {
            text: TEXTS[language].openApp,
            web_app: { url: `${publicUrl}/parent` },
          },
        ],
      ],
    };
  }

  private prefsKeyboard(link: Row, language: ParentLanguage) {
    const t = TEXTS[language];
    return {
      inline_keyboard: PREFS.map((pref) => [
        {
          text: `${Number(link[pref.column]) === 1 ? '✅' : '⬜'} ${t[pref.key]}`,
          callback_data: `pref:${pref.key}`,
        },
      ]),
    };
  }

  private async askContact(
    chatId: number,
    language: ParentLanguage,
  ): Promise<void> {
    const t = TEXTS[language];
    await this.telegram.sendMessage(chatId, t.askContact, {
      reply_markup: {
        keyboard: [[{ text: t.shareButton, request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
  }

  private roleLabel(role: string, language: ParentLanguage): string {
    const index = (BOT_ROLE_ORDER as readonly string[]).indexOf(role);
    return BOT_FLOW[language].roles[index] ?? role;
  }

  /** «Kabinet» (Telegram mini app) tugmasi qatori; manzil https bo‘lmasa — yo‘q. */
  private cabinetRow(language: ParentLanguage) {
    const url = this.staffLinks.cabinetUrl();
    return url
      ? [{ text: BOT_FLOW[language].cabinetBtn, web_app: { url } }]
      : null;
  }

  /**
   * Pastdagi «Raqamni ulashish» / «Kabinet» klaviaturasini olib tashlaydi (ulangandan keyin kerak emas).
   * Inline tugmali xabar eski klaviaturani yopmaydi, shuning uchun ko‘rinmas xabar yuborilib, darhol o‘chiriladi.
   */
  private async clearReplyKeyboard(chatId: number): Promise<void> {
    try {
      const sent = await this.telegram.sendMessage(chatId, '✅', {
        reply_markup: { remove_keyboard: true },
        disable_notification: true,
      });
      const id = (sent as { message_id?: number } | undefined)?.message_id;
      if (id)
        await this.telegram.call('deleteMessage', {
          chat_id: chatId,
          message_id: id,
        });
    } catch (error) {
      this.logger.warn(`Klaviaturani yopish: ${(error as Error).message}`);
    }
  }

  /** Ulangan foydalanuvchida eski klaviatura qolgan bo‘lishi mumkin: har chat uchun bir marta tozalanadi. */
  private async clearReplyKeyboardOnce(chatId: number): Promise<void> {
    const first = await this.redis
      .getClient()
      .set(`edavomat:bot:kbd-cleared:${chatId}`, '1', 'EX', 90 * 86400, 'NX');
    if (first === 'OK') await this.clearReplyKeyboard(chatId);
  }

  /** Yangi foydalanuvchi: qisqa tushuntirish va ikki tugma — «Raqamni ulashish» (ota-ona) va «Kabinet» (xodim/o‘quvchi). */
  private async sendWelcome(
    chatId: number,
    language: ParentLanguage,
  ): Promise<void> {
    await this.redis.getClient().del(`edavomat:bot:kbd-cleared:${chatId}`);
    await this.telegram.sendMessage(chatId, BOT_FLOW[language].welcome, {
      reply_markup: {
        keyboard: [
          [{ text: TEXTS[language].shareButton, request_contact: true }],
          [{ text: BOT_FLOW[language].cabinetBtn }],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
  }

  /** Xodim/o‘quvchi yo‘li: kabinetni Telegram ichida ochish (birinchi marta login-parol bilan ulanadi). */
  private async sendStaffIntro(
    chatId: number,
    language: ParentLanguage,
  ): Promise<void> {
    const f = BOT_FLOW[language];
    const row = this.cabinetRow(language);
    await this.telegram.sendMessage(
      chatId,
      row ? f.staffIntro : f.staffIntroNoUrl,
      {
        reply_markup: {
          inline_keyboard: row ? [row] : [],
        },
      },
    );
  }

  /** Ulangan foydalanuvchining bosh xabari: qaysi rolda ulangani va kerakli tugmalar. */
  private async sendHome(
    chatId: number,
    language: ParentLanguage,
    link: Row | null,
    staff: StaffProfile | null,
  ): Promise<void> {
    const f = BOT_FLOW[language];
    const isParent = Boolean(link?.phoneKey);
    if (!isParent && !staff) return this.sendWelcome(chatId, language);
    await this.clearReplyKeyboardOnce(chatId);

    const lines: string[] = [f.homeTitle, ''];
    const keyboard: {
      text: string;
      web_app?: { url: string };
      callback_data?: string;
    }[][] = [];
    if (isParent && link) {
      const children = await this.parents.childrenOf(str(link.phoneKey));
      lines.push(f.homeParent.replace('{{count}}', String(children.length)));
      const app = this.appButton(language);
      if (app) keyboard.push(app.inline_keyboard[0] ?? []);
      if (this.face.enabled)
        keyboard.push([
          { text: FACE_TEXTS[language].addButton, callback_data: 'face:start' },
        ]);
    } else if (staff) {
      // Xodim ham ota-ona bo‘lishi mumkin: raqam bo‘yicha yoki (yoqilgan bo‘lsa) rasm orqali farzandini ulaydi.
      keyboard.push([
        this.face.enabled
          ? {
              text: FACE_TEXTS[language].addButton,
              callback_data: 'face:start',
            }
          : { text: f.imParent, callback_data: 'role:parent' },
      ]);
    }
    if (staff) {
      lines.push(
        f.homeStaff
          .replace('{{role}}', this.roleLabel(staff.role, language))
          .replace('{{name}}', escapeHtml(staff.name)),
      );
      const row = this.cabinetRow(language);
      if (row) keyboard.push(row);
    }
    keyboard.push([{ text: f.settingsBtn, callback_data: 'home:settings' }]);
    await this.telegram.sendMessage(chatId, lines.join('\n'), {
      reply_markup: { inline_keyboard: keyboard },
    });
  }

  /** Sozlamalar tugmalari: ota-ona xabarlari (bo‘lsa) va kabinet bildirishnomalari (xodim bo‘lsa). */
  private settingsKeyboard(
    link: Row | null,
    staff: StaffProfile | null,
    language: ParentLanguage,
  ) {
    const f = BOT_FLOW[language];
    const rows = link?.phoneKey
      ? [...this.prefsKeyboard(link, language).inline_keyboard]
      : [];
    if (staff) {
      rows.push([
        {
          text: `${staff.notifyEnabled ? '✅' : '⬜'} ${f.cabinetBtn}: ${f.staffNotifyLabel}`,
          callback_data: 'staff:toggle',
        },
      ]);
    }
    rows.push([{ text: f.langButton, callback_data: 'lang:pick' }]);
    return { inline_keyboard: rows };
  }

  private async sendSettings(
    chatId: number,
    language: ParentLanguage,
    link: Row | null,
    staff: StaffProfile | null,
  ): Promise<void> {
    if (!link?.phoneKey && !staff) return this.sendWelcome(chatId, language);
    await this.telegram.sendMessage(
      chatId,
      link?.phoneKey
        ? TEXTS[language].settingsTitle
        : BOT_FLOW[language].staffSettingsTitle,
      { reply_markup: this.settingsKeyboard(link, staff, language) },
    );
  }

  private async linkStaff(
    chatId: number,
    code: string,
    from: TgUser,
    language: ParentLanguage,
  ): Promise<void> {
    const f = BOT_FLOW[language];
    const result = await this.staffLinks.consume(code, {
      id: from.id,
      username: from.username,
      language,
    });
    if (!result.ok) {
      const reasons = {
        invalid: f.linkInvalid,
        taken: f.linkTaken,
        inactive: f.linkInactive,
        throttled: f.linkThrottled,
      } as const;
      await this.telegram.sendMessage(chatId, reasons[result.reason]);
      return;
    }
    await this.clearReplyKeyboard(chatId);
    await this.staffLinks.announceLinked(
      chatId,
      language,
      result.name,
      result.role,
    );
    await this.linkParentSideOfStaff(from, chatId, language);
  }

  /**
   * Xodim ro‘yxatdan o‘tgan raqami farzandlarning ota-onasi sifatida ham biriktirilgan bo‘lsa
   * (o‘qituvchi ham ota-ona), ota-ona tomoni avtomatik ulanadi: alohida «Raqamni ulashish» shart emas.
   * Qaytadi: ulandimi (yangi).
   */
  private async linkParentSideOfStaff(
    user: TgUser,
    chatId: number,
    language: ParentLanguage,
  ): Promise<boolean> {
    const [row]: Row[] = await this.dataSource.query(
      `SELECT u.phoneKey, pl.phoneKey AS parentKey
         FROM user_telegram_links l JOIN users u ON u.id = l.userId
         LEFT JOIN parent_telegram_links pl ON pl.telegramUserId = l.telegramUserId
        WHERE l.telegramUserId = ?`,
      [user.id],
    );
    const key = typeof row?.phoneKey === 'string' ? row.phoneKey : '';
    if (!key || row?.parentKey) return false;
    const children = await this.parents.childrenOf(key);
    if (children.length === 0) return false;
    await this.dataSource.query(
      `INSERT INTO parent_telegram_links (telegramUserId, chatId, phoneKey, language)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE chatId = VALUES(chatId), phoneKey = VALUES(phoneKey), blockedAt = NULL`,
      [user.id, chatId, key, language],
    );
    const t = TEXTS[language];
    await this.clearReplyKeyboard(chatId);
    const list = children
      .map(
        (child) =>
          `• <b>${escapeHtml(niceName(`${child.lastName} ${child.firstName}`))}</b>${child.className ? ` · ${escapeHtml(child.className)}` : ''}`,
      )
      .join('\n');
    await this.telegram.sendMessage(
      chatId,
      fill(t.linked, { children: list }, ['children']),
      { reply_markup: this.appButton(language) ?? { remove_keyboard: true } },
    );
    return true;
  }

  private async onMessage(message: TgMessage): Promise<void> {
    if (message.chat.type !== 'private' || !message.from) return;
    const user = message.from;
    const chatId = message.chat.id;
    const link = await this.link(user.id);
    const staff = await this.staffLinks.staffProfile(user.id);
    const language = this.languageOf(link, user);
    const t = TEXTS[language];
    const f = BOT_FLOW[language];
    const isParent = Boolean(link?.phoneKey);

    if (message.contact) {
      // Faqat o‘z raqamini ulashishi mumkin (Telegram tasdiqlagan user_id).
      if (message.contact.user_id !== user.id) {
        await this.telegram.sendMessage(chatId, t.notYourContact);
        return;
      }
      await this.linkPhone(
        user,
        chatId,
        message.contact.phone_number,
        language,
        Boolean(staff),
      );
      return;
    }

    const text = (message.text ?? '').trim();
    const command = text.split(/[\s@]/)[0]?.toLowerCase() ?? '';

    // Farzandni rasm orqali qo‘shish: bosqichma-bosqich (sana → rasm → ota/ona). Buyruq yozilsa — bekor qilinadi.
    const faceState = await this.faceState(user.id);
    if (faceState) {
      if (text.startsWith('/')) await this.faceClear(user.id);
      else if (await this.faceStep(message, faceState, language)) return;
    }

    // Xodimni saytdagi profilga ulash: /start link_KOD.
    const linkCode = /^\/start(?:@\w+)?\s+link_([A-Za-z0-9]{8})$/i.exec(text);
    if (linkCode) {
      await this.linkStaff(chatId, linkCode[1] ?? '', user, language);
      return;
    }

    // Shartlar va yordam — Click/Telegram talabi: ulanmagan foydalanuvchi ham ko‘ra olishi kerak.
    if (command === '/terms') {
      await this.telegram.sendMessage(
        chatId,
        await this.billing.terms(language),
      );
      return;
    }
    if (command === '/support') {
      await this.telegram.sendMessage(
        chatId,
        await this.billing.supportText(language),
      );
      return;
    }

    if (command === '/start') {
      // Xodim bo‘lib kirgan, lekin farzandlari ham bor: ota-ona tomoni avtomatik ulanadi.
      if (
        staff &&
        !isParent &&
        (await this.linkParentSideOfStaff(user, chatId, language))
      )
        return;
      return this.sendHome(chatId, language, link, staff);
    }
    if (command === '/lang') return this.sendLanguagePicker(chatId);

    const cabinetLabels = PARENT_LANGUAGES.map((l) => BOT_FLOW[l].cabinetBtn);
    if (
      command === '/kabinet' ||
      command === '/cabinet' ||
      cabinetLabels.includes(text)
    ) {
      const row = this.cabinetRow(language);
      if (staff && row) {
        await this.telegram.sendMessage(
          chatId,
          f.homeStaff
            .replace('{{role}}', this.roleLabel(staff.role, language))
            .replace('{{name}}', escapeHtml(staff.name)),
          { reply_markup: { inline_keyboard: [row] } },
        );
      } else {
        await this.sendStaffIntro(chatId, language);
      }
      return;
    }

    if (command === '/settings')
      return this.sendSettings(chatId, language, link, staff);

    if (command === '/stop') {
      if (!isParent && !staff) return this.sendWelcome(chatId, language);
      if (isParent && link) {
        await this.dataSource.query(
          'UPDATE parent_telegram_links SET notifyArrival = 0, notifyLeave = 0, notifyAbsent = 0, notifyExcuse = 0, notifyNews = 0 WHERE id = ?',
          [Number(link.id)],
        );
      }
      if (staff) await this.staffLinks.setNotifyByTelegram(user.id, false);
      const fresh = await this.link(user.id);
      const freshStaff = staff
        ? await this.staffLinks.staffProfile(user.id)
        : null;
      if (isParent) {
        await this.telegram.sendMessage(chatId, t.settingsTitle, {
          reply_markup: this.settingsKeyboard(fresh, freshStaff, language),
        });
      } else {
        await this.telegram.sendMessage(chatId, f.staffStopped);
      }
      return;
    }

    const isHelp = command === '/help' || command === '/yordam';
    const parentOnly = ['/davomat', '/app'].includes(command);

    if (!isParent && !staff) return this.sendWelcome(chatId, language);

    if (parentOnly && !isParent) {
      await this.telegram.sendMessage(chatId, f.notParentCmd);
      return;
    }

    if (command === '/farzand' && this.face.enabled) {
      await this.faceStart(user, chatId, language, str(link?.phoneKey ?? ''));
    } else if (command === '/davomat') {
      const children = await this.parents.childrenOf(str(link?.phoneKey));
      if (children.length === 0) {
        await this.telegram.sendMessage(chatId, t.notFound);
      } else if (children.length === 1 && children[0] && link) {
        await this.sendCard(chatId, link, language, children[0].personId);
      } else {
        const month = tashkentParts(new Date()).date.slice(0, 7);
        await this.telegram.sendMessage(chatId, t.pickChild, {
          reply_markup: {
            inline_keyboard: children.map((child) => [
              {
                text: niceName(`${child.lastName} ${child.firstName}`),
                callback_data: `card:${child.personId}:${month}`,
              },
            ]),
          },
        });
      }
    } else if (command === '/app') {
      await this.telegram.sendMessage(chatId, t.openApp, {
        reply_markup: this.appButton(language),
      });
    } else {
      // /help yoki tushunarsiz matn: roliga mos yordam.
      void isHelp;
      const parts = [
        ...(isParent ? [t.help] : []),
        ...(staff ? [f.helpStaff] : []),
      ];
      await this.telegram.sendMessage(chatId, parts.join('\n\n'));
    }
  }

  private async linkPhone(
    user: TgUser,
    chatId: number,
    phone: string,
    language: ParentLanguage,
    isStaff = false,
  ): Promise<void> {
    const t = TEXTS[language];
    const f = BOT_FLOW[language];
    const key = phoneKeyOf(phone);
    const children = key ? await this.parents.childrenOf(key) : [];
    // Bir raqam bir vaqtda ota-ona ham, xodim ham bo‘lishi mumkin: ikkalasi ham ulanadi.
    const staffMatch = key
      ? await this.staffLinks.linkByPhone(
          { id: user.id, username: user.username, language },
          key,
        )
      : ({ status: 'none' } as const);

    if (children.length > 0 || staffMatch.status === 'linked')
      await this.clearReplyKeyboard(chatId);
    if (staffMatch.status === 'linked') {
      await this.staffLinks.announceLinked(
        chatId,
        language,
        staffMatch.name,
        staffMatch.role,
      );
    }

    if (children.length === 0) {
      if (staffMatch.status === 'linked') return;
      // Tupik emas: «Kabinet» tugmasi doim ko‘rsatiladi; rasm orqali qo‘shish yoqilgan bo‘lsa — shu ham taklif qilinadi.
      const row = this.cabinetRow(language);
      const rows: {
        text: string;
        web_app?: { url: string };
        callback_data?: string;
      }[][] = row ? [row] : [];
      let message =
        staffMatch.status === 'needLogin'
          ? f.staffNeedLogin
          : t.notFound + f.notFoundStaffHint;
      if (key && this.face.enabled) {
        // Telegram tasdiqlagan raqam: farzandni rasm bilan qo‘shishda shu raqam ota-ona raqami sifatida saqlanadi.
        await this.redis
          .getClient()
          .set(`edavomat:bot:face-phone:${user.id}`, key, 'EX', 1800);
        rows.unshift([
          {
            text: FACE_TEXTS[language].offerButton,
            callback_data: 'face:start',
          },
        ]);
        message += `\n\n${FACE_TEXTS[language].offer}`;
      }
      await this.telegram.sendMessage(chatId, message, {
        reply_markup: { inline_keyboard: rows },
      });
      return;
    }

    await this.dataSource.query(
      `INSERT INTO parent_telegram_links (telegramUserId, chatId, phoneKey, language)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE chatId = VALUES(chatId), phoneKey = VALUES(phoneKey), blockedAt = NULL`,
      [user.id, chatId, key, language],
    );
    const list = children
      .map(
        (child) =>
          `• <b>${escapeHtml(niceName(`${child.lastName} ${child.firstName}`))}</b>${child.className ? ` · ${escapeHtml(child.className)}` : ''}`,
      )
      .join('\n');
    await this.telegram.sendMessage(
      chatId,
      fill(t.linked, { children: list }, ['children']),
      {
        reply_markup: this.appButton(language) ?? { remove_keyboard: true },
      },
    );
    if (staffMatch.status === 'needLogin') {
      const row = this.cabinetRow(language);
      await this.telegram.sendMessage(chatId, f.staffNeedLogin, {
        reply_markup: { inline_keyboard: row ? [row] : [] },
      });
    }
    // Xodim ham bo‘lsa: chatdagi alohida buyruqlar ro‘yxati o‘chiriladi (umumiy ro‘yxatda ikkalasi ham bor).
    if (isStaff || staffMatch.status === 'linked') {
      await this.telegram
        .call('deleteMyCommands', {
          scope: { type: 'chat', chat_id: chatId },
        })
        .catch(() => undefined);
    }
  }

  // ───────────────────────── farzandni rasm orqali qo‘shish ─────────────────────────

  private faceKey(userId: number): string {
    return `edavomat:bot:face:${userId}`;
  }

  private async faceState(userId: number): Promise<FaceState | null> {
    const raw = await this.redis.getClient().get(this.faceKey(userId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as FaceState;
    } catch {
      return null;
    }
  }

  private async faceSave(userId: number, state: FaceState): Promise<void> {
    await this.redis
      .getClient()
      .set(this.faceKey(userId), JSON.stringify(state), 'EX', 900);
  }

  private async faceClear(userId: number): Promise<void> {
    await this.redis.getClient().del(this.faceKey(userId));
  }

  /** Boshlash: raqam ma’lum bo‘lishi shart (Telegram tasdiqlagan); aks holda avval raqamni ulashish so‘raladi. */
  private async faceStart(
    user: TgUser,
    chatId: number,
    language: ParentLanguage,
    knownKey: string,
  ): Promise<void> {
    const texts = FACE_TEXTS[language];
    if (!this.face.enabled) return;
    const key =
      knownKey ||
      (await this.redis
        .getClient()
        .get(`edavomat:bot:face-phone:${user.id}`)) ||
      '';
    if (!key) {
      await this.askContact(chatId, language);
      await this.telegram.sendMessage(chatId, texts.needPhone);
      return;
    }
    await this.faceSave(user.id, { step: 'date', phoneKey: key });
    await this.telegram.sendMessage(chatId, texts.askDate, {
      reply_markup: {
        inline_keyboard: [
          [{ text: texts.cancelButton, callback_data: 'face:cancel' }],
        ],
      },
    });
  }

  private parseBirthDate(text: string): string | null {
    const match =
      /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text) ??
      /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (!match) return null;
    const iso = text.includes('-') && /^\d{4}/.test(text);
    const [year, month, day] = iso
      ? [Number(match[1]), Number(match[2]), Number(match[3])]
      : [Number(match[3]), Number(match[2]), Number(match[1])];
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day ||
      year < 1995 ||
      date.getTime() > Date.now()
    )
      return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /** Bosqich xabari. true — xabar shu oqimga tegishli va qayta ishlandi. */
  private async faceStep(
    message: TgMessage,
    state: FaceState,
    language: ParentLanguage,
  ): Promise<boolean> {
    const user = message.from;
    if (!user) return false;
    const chatId = message.chat.id;
    const texts = FACE_TEXTS[language];
    if (state.step === 'date') {
      const date = this.parseBirthDate((message.text ?? '').trim());
      if (!date) {
        await this.telegram.sendMessage(chatId, texts.badDate);
        return true;
      }
      await this.faceSave(user.id, { ...state, step: 'photo', date });
      await this.telegram.sendMessage(chatId, texts.askPhoto, {
        reply_markup: {
          inline_keyboard: [
            [{ text: texts.cancelButton, callback_data: 'face:cancel' }],
          ],
        },
      });
      return true;
    }
    if (state.step !== 'photo') return false;

    const fileId =
      message.photo?.[message.photo.length - 1]?.file_id ??
      (message.document?.mime_type?.startsWith('image/')
        ? message.document.file_id
        : undefined);
    if (!fileId) {
      await this.telegram.sendMessage(chatId, texts.notPhoto);
      return true;
    }
    let result: FaceMatchResult;
    try {
      const photo = await this.telegram.downloadFile(fileId, 8 * 1024 * 1024);
      result = await this.face.match(photo, state.date ?? '', {
        telegramUserId: user.id,
        phoneKey: state.phoneKey,
      });
    } catch (error) {
      this.logger.warn(`Rasm bilan ulash: ${(error as Error).message}`);
      await this.telegram.sendMessage(chatId, texts.error);
      return true;
    }
    const retry = {
      reply_markup: {
        inline_keyboard: [
          [{ text: texts.cancelButton, callback_data: 'face:cancel' }],
        ],
      },
    };
    switch (result.status) {
      case 'MATCHED':
        await this.faceSave(user.id, {
          ...state,
          step: 'relation',
          personId: result.personId,
        });
        await this.telegram.sendMessage(
          chatId,
          fill(texts.matched, {
            name: escapeHtml(niceName(result.name ?? '')),
          }),
          {
            reply_markup: {
              inline_keyboard: [
                [
                  { text: texts.father, callback_data: 'facerel:FATHER' },
                  { text: texts.mother, callback_data: 'facerel:MOTHER' },
                ],
              ],
            },
          },
        );
        break;
      case 'NO_FACE':
        await this.telegram.sendMessage(chatId, texts.noFace, retry);
        break;
      case 'MANY_FACES':
        await this.telegram.sendMessage(chatId, texts.manyFaces, retry);
        break;
      case 'SMALL_FACE':
        await this.telegram.sendMessage(chatId, texts.smallFace, retry);
        break;
      case 'NO_CANDIDATES':
        await this.faceClear(user.id);
        await this.telegram.sendMessage(chatId, texts.noCandidates);
        break;
      case 'ERROR':
        await this.telegram.sendMessage(chatId, texts.error, retry);
        break;
      default:
        if (result.top && result.top.length > 0) {
          // Ishonchsiz: eng o‘xshash nomzodlar ro‘yxati (foiz bilan) — ota-ona o‘zi tanlaydi.
          await this.faceSave(user.id, {
            ...state,
            step: 'pick',
            candidates: result.top,
          });
          await this.telegram.sendMessage(
            chatId,
            `${texts.pickTitle}\n\n${texts.pickWarning}`,
            {
              reply_markup: {
                inline_keyboard: [
                  ...result.top.map((item) => [
                    {
                      text: `${niceName(item.name)}${item.className ? ` · ${item.className}` : ''} — ${item.percent}%`,
                      callback_data: `facepick:${item.personId}`,
                    },
                  ]),
                  [{ text: texts.pickNone, callback_data: 'face:cancel' }],
                ],
              },
            },
          );
        } else {
          await this.telegram.sendMessage(chatId, texts.notMatched, retry);
        }
    }
    return true;
  }

  /**
   * Ota/ona tanlandi: ota-ona raqami o‘quvchining ota-ona yozuviga qo‘shiladi (bo‘sh joyga; boshqa raqam bor bo‘lsa
   * ustiga yozilmaydi) va oddiy ulanish oqimi ishga tushadi.
   */
  private async faceCallback(
    callback: TgCallback,
    chatId: number,
    data: string,
  ): Promise<void> {
    const user = callback.from;
    const link = await this.link(user.id);
    const language = this.languageOf(link, user);
    const texts = FACE_TEXTS[language];
    if (data === 'face:cancel') {
      await this.faceClear(user.id);
      await this.telegram.sendMessage(chatId, texts.cancel);
      return;
    }
    if (data === 'face:start') {
      await this.faceStart(user, chatId, language, str(link?.phoneKey ?? ''));
      return;
    }
    const state = await this.faceState(user.id);
    if (data.startsWith('facepick:')) {
      const picked = state?.candidates?.find(
        (item) => `facepick:${item.personId}` === data,
      );
      if (!state || state.step !== 'pick' || !picked) {
        await this.telegram.sendMessage(chatId, texts.error);
        return;
      }
      await this.face.recordPick(
        { telegramUserId: user.id, phoneKey: state.phoneKey },
        state.date ?? '',
        picked,
      );
      await this.faceSave(user.id, {
        step: 'relation',
        phoneKey: state.phoneKey,
        date: state.date,
        personId: picked.personId,
        picked: true,
      });
      await this.telegram.sendMessage(
        chatId,
        fill(texts.pickedAsk, { name: escapeHtml(niceName(picked.name)) }),
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: texts.father, callback_data: 'facerel:FATHER' },
                { text: texts.mother, callback_data: 'facerel:MOTHER' },
              ],
            ],
          },
        },
      );
      return;
    }
    const relation = data === 'facerel:MOTHER' ? 'MOTHER' : 'FATHER';
    if (!state || state.step !== 'relation' || !state.personId) {
      await this.telegram.sendMessage(chatId, texts.error);
      return;
    }
    await this.faceClear(user.id);
    const outcome = await this.face.attachChild(
      state.personId,
      relation,
      state.phoneKey,
      state.picked ? 'FACE_PICK' : 'FACE',
      null,
      null,
      { requester: { telegramUserId: user.id, chatId } },
    );
    if (outcome === 'OCCUPIED') {
      await this.telegram.sendMessage(chatId, texts.occupied);
      return;
    }
    if (outcome === 'PENDING') {
      // Ota-ona hisobi ulanadi (tasdiqlangach xabarlar shu chatga boradi), farzand esa administrator tasdig‘idan keyin ko‘rinadi.
      await this.dataSource.query(
        `INSERT INTO parent_telegram_links (telegramUserId, chatId, phoneKey, language)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE chatId = VALUES(chatId), phoneKey = VALUES(phoneKey), blockedAt = NULL`,
        [user.id, chatId, state.phoneKey, language],
      );
      await this.telegram.sendMessage(chatId, texts.pending);
      return;
    }
    const staff = await this.staffLinks.staffProfile(user.id);
    await this.linkPhone(
      user,
      chatId,
      `+998${state.phoneKey}`,
      language,
      Boolean(staff),
    );
  }

  private async onCallback(callback: TgCallback): Promise<void> {
    const chatId = callback.message?.chat.id;
    const data = callback.data ?? '';
    if (!chatId) return;
    const answer = () =>
      this.telegram
        .call('answerCallbackQuery', { callback_query_id: callback.id })
        .catch(() => undefined);

    if (
      data === 'face:start' ||
      data === 'face:cancel' ||
      data.startsWith('facerel:') ||
      data.startsWith('facepick:')
    ) {
      await answer();
      await this.faceCallback(callback, chatId, data);
      return;
    }

    if (data === 'lang:pick') {
      await answer();
      await this.sendLanguagePicker(chatId);
      return;
    }

    if (data === 'role:parent' || data === 'role:staff') {
      await answer();
      const current = await this.link(callback.from.id);
      const language = this.languageOf(current, callback.from);
      if (data === 'role:parent') await this.askContact(chatId, language);
      else await this.sendStaffIntro(chatId, language);
      return;
    }

    if (data === 'home:settings' || data === 'staff:toggle') {
      await answer();
      const current = await this.link(callback.from.id);
      let staff = await this.staffLinks.staffProfile(callback.from.id);
      const language = this.languageOf(current, callback.from);
      if (data === 'home:settings') {
        await this.sendSettings(chatId, language, current, staff);
        return;
      }
      if (!staff) return;
      await this.staffLinks.setNotifyByTelegram(
        callback.from.id,
        !staff.notifyEnabled,
      );
      staff = await this.staffLinks.staffProfile(callback.from.id);
      if (callback.message) {
        await this.telegram
          .call('editMessageReplyMarkup', {
            chat_id: chatId,
            message_id: callback.message.message_id,
            reply_markup: this.settingsKeyboard(current, staff, language),
          })
          .catch(() => undefined);
      }
      return;
    }

    if (data.startsWith('lang:')) {
      const code = data.slice(5);
      if (!isParentLanguage(code)) return void (await answer());
      await this.dataSource.query(
        `INSERT INTO parent_telegram_links (telegramUserId, chatId, language) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE chatId = VALUES(chatId), language = VALUES(language), blockedAt = NULL`,
        [callback.from.id, chatId, code],
      );
      await answer();
      const link = await this.link(callback.from.id);
      const staff = await this.staffLinks.staffProfile(callback.from.id);
      if (link?.phoneKey || staff) {
        await this.telegram.sendMessage(chatId, TEXTS[code].langChanged);
        await this.sendHome(chatId, code, link, staff);
      } else {
        await this.sendWelcome(chatId, code);
      }
      return;
    }

    const cardMatch = /^card:(\d{1,10}):(20\d{2}-(?:0[1-9]|1[0-2]))$/.exec(
      data,
    );
    if (cardMatch) {
      await answer();
      const link = await this.link(callback.from.id);
      if (!link || link.phoneKey === null) return;
      await this.sendCard(
        chatId,
        link,
        this.languageOf(link, callback.from),
        Number(cardMatch[1]),
        cardMatch[2],
      );
      return;
    }

    if (data.startsWith('pref:')) {
      const link = await this.link(callback.from.id);
      const pref = PREFS.find((item) => item.key === data.slice(5));
      if (!link || !pref) return void (await answer());
      const next = Number(link[pref.column]) === 1 ? 0 : 1;
      await this.dataSource.query(
        `UPDATE parent_telegram_links SET ${pref.column} = ? WHERE id = ?`,
        [next, Number(link.id)],
      );
      const fresh = (await this.link(callback.from.id)) ?? link;
      await answer();
      if (callback.message) {
        await this.telegram
          .call('editMessageReplyMarkup', {
            chat_id: chatId,
            message_id: callback.message.message_id,
            reply_markup: this.prefsKeyboard(
              fresh,
              this.languageOf(fresh, callback.from),
            ),
          })
          .catch(() => undefined);
      }
      return;
    }
    await answer();
  }
}
