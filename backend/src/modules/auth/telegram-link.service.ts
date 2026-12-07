import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { DataSource } from 'typeorm';

import {
  initDataUser,
  verifyInitData,
} from '../parent-notify/telegram-init-data.guard';
import {
  BOT_CMD_ORDER,
  BOT_FLOW,
  BOT_ROLE_ORDER,
} from '../parent-notify/bot-flow-texts';
import { isParentLanguage } from '../parent-notify/parent-texts';
import type { ParentLanguage } from '../parent-notify/parent-texts';
import {
  TelegramApiService,
  telegramConfig,
} from '../parent-notify/telegram-api.service';
import { SettingsService } from '../system-settings/settings.service';
import { UserRole } from '../users/enums/user-role.enum';
import { User } from '../users/user.entity';
import { AuthService } from './auth.service';
import type { SessionDevice } from './auth.service';
import { storedLanguage } from '../notifications/telegram-texts';
import { hashLinkCode } from './telegram-link.util';

/** Ulash kodi amal qilish muddati. */
const CODE_TTL_MS = 5 * 60 * 1000;
/** Telegram orqali kirish `initData` si shundan eski bo‘lmasligi kerak. */
const INIT_DATA_MAX_AGE_SECONDS = 3600;
/** Telegram orqali ochilgan sessiya muddati (yangilanganda uzaytirilmaydi). */
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/** O‘xshash belgilarsiz (0/O, 1/I) kod alifbosi. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

interface LinkRow {
  id: number;
  notifyEnabled: number;
  userId: number;
  telegramUserId: string | number;
  telegramUsername: string | null;
  linkedAt: Date;
  lastLoginAt: Date | null;
}

/** Xodimlarning Telegram hisobi bilan bog‘lanishi va mini app orqali kirishi. */
/** Telefon raqami bo‘yicha parolsiz ulanmaydigan rollar: birinchi marta login va parol kerak. */
const PHONE_LOGIN_ADMIN_ROLES: UserRole[] = [
  UserRole.SUPER_ADMIN,
  UserRole.REGION_ADMIN,
  UserRole.DISTRICT_ADMIN,
  UserRole.SCHOOL_ADMIN,
];

@Injectable()
export class TelegramLinkService {
  private readonly logger = new Logger(TelegramLinkService.name);

  private username: { value: string; at: number } | null = null;
  private readonly failures = new Map<number, { count: number; at: number }>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly authService: AuthService,
    private readonly telegram: TelegramApiService,
    private readonly settings: SettingsService,
  ) {}

  private async botUsername(): Promise<string> {
    if (this.username && Date.now() - this.username.at < 10 * 60 * 1000)
      return this.username.value;
    if (!this.telegram.configured)
      throw new BadRequestException(
        'Telegram bot hali sozlanmagan. Tizim sozlamalarida bot tokenini kiriting.',
      );
    const me = await this.telegram
      .call<{ username?: string }>('getMe')
      .catch(() => {
        throw new BadRequestException('Telegram botiga ulanib bo‘lmadi');
      });
    if (!me.username) throw new BadRequestException('Bot nomi topilmadi');
    this.username = { value: me.username, at: Date.now() };
    return me.username;
  }

  /** Mini app manzili (faqat https). */
  cabinetUrl(): string | null {
    const { publicUrl } = telegramConfig();
    return publicUrl.startsWith('https://') ? `${publicUrl}/tg` : null;
  }

  async status(userId: number) {
    const [row] = await this.dataSource.query<LinkRow[]>(
      'SELECT * FROM user_telegram_links WHERE userId = ?',
      [userId],
    );
    return {
      linked: Boolean(row),
      username: row?.telegramUsername ?? null,
      linkedAt: row?.linkedAt ?? null,
      lastLoginAt: row?.lastLoginAt ?? null,
      botConfigured: this.telegram.configured,
      notify: row ? Number(row.notifyEnabled) === 1 : true,
    };
  }

  /** Bir martalik kod va botga o‘tish havolasi yaratadi (oldingi ishlatilmagan kodlar bekor bo‘ladi). */
  async createCode(userId: number) {
    const username = await this.botUsername();
    const code = generateCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await this.dataSource.query(
      'DELETE FROM telegram_link_codes WHERE userId = ? AND usedAt IS NULL',
      [userId],
    );
    await this.dataSource.query(
      'INSERT INTO telegram_link_codes (userId, codeHash, expiresAt) VALUES (?, ?, ?)',
      [userId, hashLinkCode(code), expiresAt],
    );
    return {
      code,
      expiresAt,
      deepLink: `https://t.me/${username}?start=link_${code}`,
      botUsername: username,
    };
  }

  /** Bildirishnomalarni Telegramga yuborishni yoqadi/o‘chiradi. */
  async setNotify(userId: number, enabled: boolean): Promise<void> {
    await this.dataSource.query(
      'UPDATE user_telegram_links SET notifyEnabled = ? WHERE userId = ?',
      [enabled ? 1 : 0, userId],
    );
  }

  /** Ulashni uzadi va Telegram orqali ochilgan sessiyalarni tugatadi. */
  async unlink(userId: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.query('DELETE FROM user_telegram_links WHERE userId = ?', [
        userId,
      ]);
      await manager.query(
        `UPDATE auth_sessions SET revokedAt = NOW(3)
          WHERE userId = ? AND channel = 'telegram' AND revokedAt IS NULL`,
        [userId],
      );
    });
  }

  /** Bot kodni qabul qiladi (`/start link_KOD`). Xato bo‘lsa foydalanuvchiga ko‘rsatiladigan matn bilan `ok:false`. */
  async consume(
    code: string,
    telegram: { id: number; username?: string; language?: string },
  ): Promise<
    | { ok: true; name: string; role: UserRole }
    | { ok: false; reason: 'invalid' | 'taken' | 'inactive' | 'throttled' }
  > {
    const failed = this.failures.get(telegram.id);
    if (failed && Date.now() - failed.at < 10 * 60 * 1000 && failed.count >= 5)
      return { ok: false, reason: 'throttled' };

    const bad = (reason: 'invalid' | 'taken' | 'inactive') => {
      const current = this.failures.get(telegram.id);
      this.failures.set(telegram.id, {
        count:
          current && Date.now() - current.at < 10 * 60 * 1000
            ? current.count + 1
            : 1,
        at: Date.now(),
      });
      return { ok: false as const, reason };
    };

    if (!/^[A-Za-z0-9]{8}$/.test(code)) return bad('invalid');

    return this.dataSource.transaction(async (manager) => {
      const [row] = await manager.query<{ id: number; userId: number }[]>(
        `SELECT id, userId FROM telegram_link_codes
          WHERE codeHash = ? AND usedAt IS NULL AND expiresAt > NOW(3) FOR UPDATE`,
        [hashLinkCode(code)],
      );
      if (!row) return bad('invalid');

      const [user] = await manager.query<
        {
          id: number;
          firstName: string | null;
          lastName: string | null;
          login: string;
          role: UserRole;
          isActive: number;
        }[]
      >(
        'SELECT id, firstName, lastName, login, role, isActive FROM users WHERE id = ?',
        [row.userId],
      );
      if (!user || !user.isActive) return bad('inactive');

      const [other] = await manager.query<{ userId: number }[]>(
        'SELECT userId FROM user_telegram_links WHERE telegramUserId = ?',
        [telegram.id],
      );
      if (other && Number(other.userId) !== user.id) return bad('taken');

      await manager.query(
        `INSERT INTO user_telegram_links (userId, telegramUserId, telegramUsername, language)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE telegramUserId = VALUES(telegramUserId),
           telegramUsername = VALUES(telegramUsername), language = VALUES(language),
           notifyEnabled = 1, linkedAt = NOW(3)`,
        [
          user.id,
          telegram.id,
          telegram.username ?? null,
          storedLanguage(telegram.language),
        ],
      );
      await manager.query(
        'UPDATE telegram_link_codes SET usedAt = NOW(3) WHERE id = ?',
        [row.id],
      );
      this.failures.delete(telegram.id);

      const name =
        [user.lastName, user.firstName].filter(Boolean).join(' ') || user.login;
      return { ok: true as const, name, role: user.role };
    });
  }

  /**
   * Telefon raqami bo‘yicha xodimni aniqlab ulaydi (raqamni Telegramning o‘zi tasdiqlagan).
   * Parolsiz faqat: bitta mos faol hisob, admin emas, o‘quvchi emas, boshqa Telegramga ulanmagan.
   * Aks holda (admin, bir nechta mos, boshqaga ulangan) — 'needLogin': login va parol bilan ulanadi.
   */
  async linkByPhone(
    telegram: { id: number; username?: string; language: string },
    phoneKey: string,
  ): Promise<
    | { status: 'none' }
    | { status: 'needLogin' }
    | { status: 'linked'; name: string; role: UserRole }
  > {
    const rows = await this.dataSource.query<
      {
        id: number;
        firstName: string | null;
        lastName: string | null;
        login: string;
        role: UserRole;
        tgId: string | number | null;
      }[]
    >(
      `SELECT u.id, u.firstName, u.lastName, u.login, u.role, l.telegramUserId AS tgId
         FROM users u LEFT JOIN user_telegram_links l ON l.userId = u.id
        WHERE u.phoneKey = ? AND u.isActive = 1 AND u.role <> ?`,
      [phoneKey, UserRole.STUDENT],
    );
    if (rows.length === 0) return { status: 'none' };
    const [user] = rows;
    if (
      rows.length > 1 ||
      !user ||
      PHONE_LOGIN_ADMIN_ROLES.includes(user.role)
    ) {
      return { status: 'needLogin' };
    }
    if (user.tgId !== null && Number(user.tgId) !== telegram.id) {
      return { status: 'needLogin' };
    }
    const [other] = await this.dataSource.query<{ userId: number }[]>(
      'SELECT userId FROM user_telegram_links WHERE telegramUserId = ?',
      [telegram.id],
    );
    if (other && Number(other.userId) !== user.id)
      return { status: 'needLogin' };

    await this.dataSource.query(
      `INSERT INTO user_telegram_links (userId, telegramUserId, telegramUsername, language)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE telegramUsername = VALUES(telegramUsername),
         language = VALUES(language), linkedAt = NOW(3)`,
      [
        user.id,
        telegram.id,
        telegram.username ?? null,
        storedLanguage(telegram.language),
      ],
    );
    this.logger.log(
      `Telegram ${telegram.id} telefon raqami bo‘yicha foydalanuvchi #${user.id} (${user.role}) ga ulandi`,
    );
    const name =
      [user.lastName, user.firstName].filter(Boolean).join(' ') || user.login;
    return { status: 'linked', name, role: user.role };
  }

  /** Telegram foydalanuvchisiga bog‘langan xodim (bot buyruqlari uchun). */
  async userOfTelegram(
    telegramUserId: number,
  ): Promise<{ userId: number; role: UserRole } | null> {
    const [row] = await this.dataSource.query<
      { userId: number; role: UserRole; isActive: number }[]
    >(
      `SELECT l.userId, u.role, u.isActive FROM user_telegram_links l
         JOIN users u ON u.id = l.userId WHERE l.telegramUserId = ?`,
      [telegramUserId],
    );
    return row && row.isActive
      ? { userId: Number(row.userId), role: row.role }
      : null;
  }

  /**
   * Faqat bosh admin uchun Telegram orqali kirish tizim sozlamasi bilan yoqiladi
   * (standart — o‘chiq); qolgan barcha rollar (sinf rahbari ham) uchun ochiq.
   */
  private assertRoleAllowed(role: UserRole): void {
    if (
      role === UserRole.SUPER_ADMIN &&
      !this.settings.getBool('telegramLoginSuperAdmin')
    ) {
      throw new ForbiddenException(
        'Bosh admin uchun Telegram orqali kirish o‘chirilgan. Saytdan kiring.',
      );
    }
  }

  /** Bot uchun: ulangan xodimning qisqa ma’lumoti (rol, ism, bildirishnoma holati). */
  async staffProfile(telegramUserId: number): Promise<{
    userId: number;
    role: UserRole;
    name: string;
    notifyEnabled: boolean;
  } | null> {
    const [row] = await this.dataSource.query<
      {
        userId: number;
        role: UserRole;
        isActive: number;
        firstName: string | null;
        lastName: string | null;
        login: string;
        notifyEnabled: number;
      }[]
    >(
      `SELECT l.userId, l.notifyEnabled, u.role, u.isActive, u.firstName, u.lastName, u.login
         FROM user_telegram_links l JOIN users u ON u.id = l.userId
        WHERE l.telegramUserId = ?`,
      [telegramUserId],
    );
    if (!row || !row.isActive) return null;
    return {
      userId: Number(row.userId),
      role: row.role,
      name:
        [row.lastName, row.firstName].filter(Boolean).join(' ') || row.login,
      notifyEnabled: Number(row.notifyEnabled) === 1,
    };
  }

  /** Botdan: kabinet bildirishnomalarini yoqish/o‘chirish. */
  async setNotifyByTelegram(
    telegramUserId: number,
    enabled: boolean,
  ): Promise<void> {
    await this.dataSource.query(
      'UPDATE user_telegram_links SET notifyEnabled = ? WHERE telegramUserId = ?',
      [enabled ? 1 : 0, telegramUserId],
    );
  }

  /**
   * Ulangandan keyin chatga tasdiq xabari, «Kabinet» tugmasi, chat menyusi va rolga mos
   * buyruqlar ro‘yxatini yuboradi. Xato bo‘lsa e’tiborsiz (asosiy ulanish bajarilgan).
   */
  async announceLinked(
    chatId: number,
    languageCode: string | undefined,
    name: string,
    role: UserRole,
  ): Promise<void> {
    const language: ParentLanguage = isParentLanguage(languageCode)
      ? languageCode
      : 'uz';
    const texts = BOT_FLOW[language];
    const url = this.cabinetUrl();
    const roleLabel = texts.roles[BOT_ROLE_ORDER.indexOf(role)] ?? role;
    const escape = (value: string) => value.replace(/[<>&]/g, '');
    await this.telegram
      .sendMessage(
        chatId,
        texts.linkOk
          .replace('{{name}}', escape(name))
          .replace('{{role}}', roleLabel),
        url
          ? {
              reply_markup: {
                inline_keyboard: [
                  [{ text: texts.cabinetBtn, web_app: { url } }],
                ],
              },
            }
          : {},
      )
      .catch(() => undefined);
    if (!url) return;
    await this.telegram
      .call('setChatMenuButton', {
        chat_id: chatId,
        menu_button: {
          type: 'web_app',
          text: texts.cabinetBtn.replace(/^\S+\s*/, '') || 'Boshqaruv paneli',
          web_app: { url },
        },
      })
      .catch(() => undefined);
    await this.telegram
      .call('setMyCommands', {
        commands: BOT_CMD_ORDER.map((command, index) => ({
          command,
          description: texts.cmds[index] ?? command,
        })),
        scope: { type: 'chat', chat_id: chatId },
      })
      .catch(() => undefined);
  }

  /**
   * Mini app ichida bir martalik ulash: Telegram imzosi + login va parol. Parol suhbatga
   * yozilmaydi (HTTPS orqali shu ilovaga yuboriladi). Muvaffaqiyatli bo‘lsa sessiya ham beriladi.
   */
  async linkWithCredentials(
    initData: string,
    login: string,
    password: string,
    device: SessionDevice = {},
  ) {
    const telegramId = verifyInitData(
      initData,
      telegramConfig().token,
      Date.now(),
      INIT_DATA_MAX_AGE_SECONDS,
    );
    const tgUser = initDataUser(initData);
    if (telegramId === null || !tgUser)
      throw new UnauthorizedException(
        'Telegram imzosi noto‘g‘ri yoki eskirgan. Mini appni qayta oching.',
      );

    // Noto‘g‘ri parolni tanlab topishga qarshi: bir Telegram hisobdan 5 urinish / 10 daqiqa.
    const failed = this.failures.get(telegramId);
    if (failed && Date.now() - failed.at < 10 * 60 * 1000 && failed.count >= 5)
      throw new ForbiddenException(
        'Juda ko‘p urinish. 10 daqiqadan keyin qayta urinib ko‘ring.',
      );
    const fail = () => {
      const current = this.failures.get(telegramId);
      this.failures.set(telegramId, {
        count:
          current && Date.now() - current.at < 10 * 60 * 1000
            ? current.count + 1
            : 1,
        at: Date.now(),
      });
    };

    let user: User;
    try {
      user = await this.authService.verifyCredentials(
        login.trim().toLowerCase(),
        password,
      );
    } catch (error: unknown) {
      fail();
      throw error;
    }

    this.assertRoleAllowed(user.role);

    const [other] = await this.dataSource.query<{ userId: number }[]>(
      'SELECT userId FROM user_telegram_links WHERE telegramUserId = ?',
      [telegramId],
    );
    if (other && Number(other.userId) !== user.id)
      throw new ConflictException(
        'Bu Telegram hisobi boshqa foydalanuvchiga ulangan. Avval u hisobdan ulanishni uzing.',
      );

    await this.dataSource.query(
      `INSERT INTO user_telegram_links (userId, telegramUserId, telegramUsername, language)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE telegramUserId = VALUES(telegramUserId),
         telegramUsername = VALUES(telegramUsername), language = VALUES(language),
         notifyEnabled = 1, linkedAt = NOW(3), lastLoginAt = NOW(3)`,
      [
        user.id,
        telegramId,
        tgUser.username ?? null,
        storedLanguage(tgUser.language_code),
      ],
    );
    this.failures.delete(telegramId);

    const name =
      [user.lastName, user.firstName].filter(Boolean).join(' ') || user.login;
    void this.announceLinked(
      telegramId,
      storedLanguage(tgUser.language_code),
      name,
      user.role,
    );

    return this.authService.loginAsUser(
      user,
      'telegram',
      SESSION_TTL_MS,
      device,
    );
  }

  /** Mini app: `initData` imzosini tekshirib, oddiy sayt sessiyasini beradi. */
  async loginWithInitData(initData: string, device: SessionDevice = {}) {
    const telegramId = verifyInitData(
      initData,
      telegramConfig().token,
      Date.now(),
      INIT_DATA_MAX_AGE_SECONDS,
    );
    if (telegramId === null)
      throw new UnauthorizedException(
        'Telegram imzosi noto‘g‘ri yoki eskirgan. Mini appni qayta oching.',
      );

    const [row] = await this.dataSource.query<{ userId: number }[]>(
      'SELECT userId FROM user_telegram_links WHERE telegramUserId = ?',
      [telegramId],
    );
    if (!row)
      throw new ForbiddenException({
        message:
          'Telegram hisobingiz hali hisobga ulanmagan. Login va parolingiz bilan ulang.',
        code: 'TELEGRAM_NOT_LINKED',
      });

    const user = await this.dataSource
      .getRepository(User)
      .findOne({ where: { id: Number(row.userId), isActive: true } });
    if (!user) throw new UnauthorizedException('Hisob faol emas');

    this.assertRoleAllowed(user.role);

    await this.dataSource.query(
      'UPDATE user_telegram_links SET lastLoginAt = NOW(3) WHERE telegramUserId = ?',
      [telegramId],
    );
    return this.authService.loginAsUser(
      user,
      'telegram',
      SESSION_TTL_MS,
      device,
    );
  }
}
