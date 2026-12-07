import 'reflect-metadata';

jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: {} }));
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  Interval: () => () => undefined,
  Timeout: () => () => undefined,
  CronExpression: {},
  ScheduleModule: {},
}));
jest.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  InjectQueue: () => () => undefined,
  WorkerHost: class {},
  OnWorkerEvent: () => () => undefined,
  BullModule: {},
}));

import { BOT_FLOW } from './bot-flow-texts';
import { ParentBotService } from './parent-bot.service';
import type { TgUpdate } from './parent-bot.service';
import { PARENT_LANGUAGES } from './parent-texts';

interface Sent {
  chatId: number;
  text: string;
  extra: Record<string, unknown>;
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\w+\}\}/g)].map((match) => match[0]).sort();

describe('Bot oqimi matnlari', () => {
  it('barcha tillarda bir xil kalitlar va joy tutuvchilar bor', () => {
    const base = BOT_FLOW.uz;
    for (const language of PARENT_LANGUAGES) {
      const texts = BOT_FLOW[language];
      expect(Object.keys(texts).sort()).toEqual(Object.keys(base).sort());
      expect(texts.roles).toHaveLength(base.roles.length);
      expect(texts.cmds).toHaveLength(base.cmds.length);
      for (const key of Object.keys(base) as (keyof typeof base)[]) {
        const value = texts[key];
        const baseValue = base[key];
        if (typeof value === 'string' && typeof baseValue === 'string') {
          expect(value.length).toBeGreaterThan(0);
          expect(placeholders(value)).toEqual(placeholders(baseValue));
        }
      }
    }
  });
});

describe('Bot: kirish oqimi (ota-ona / xodim)', () => {
  let sent: Sent[];
  let parentLink: Record<string, unknown> | null;
  let staff: {
    userId: number;
    role: string;
    name: string;
    notifyEnabled: boolean;
  } | null;
  let children: { personId: number; firstName: string; lastName: string }[];
  let bot: ParentBotService;
  let staffLinks: Record<string, jest.Mock>;
  let queries: string[];
  let firstKeyboardClear = false;
  let store: Map<string, string>;
  let faceStub: {
    enabled: boolean;
    match: jest.Mock;
    recordPick: jest.Mock;
    attachChild: jest.Mock;
  };

  const user = { id: 77, language_code: 'uz' };
  const message = (text: string, extra: Record<string, unknown> = {}) =>
    ({
      message: {
        message_id: 1,
        from: user,
        chat: { id: 77, type: 'private' },
        text,
        ...extra,
      },
    }) as TgUpdate;
  const callback = (data: string): TgUpdate => ({
    callback_query: {
      id: 'cb',
      from: user,
      data,
      message: { message_id: 5, chat: { id: 77 } },
    },
  });

  beforeEach(() => {
    sent = [];
    queries = [];
    store = new Map();
    faceStub = {
      enabled: false,
      match: jest.fn(() =>
        Promise.resolve({ status: 'NOT_MATCHED', candidates: 2 }),
      ),
      recordPick: jest.fn(() => Promise.resolve()),
      attachChild: jest.fn(() => Promise.resolve('OK')),
    };
    parentLink = null;
    staff = null;
    children = [];
    staffLinks = {
      staffProfile: jest.fn(() => Promise.resolve(staff)),
      cabinetUrl: jest.fn(() => 'https://davomat.example.uz/tg'),
      linkByPhone: jest.fn(() => Promise.resolve({ status: 'none' })),
      consume: jest.fn(() => Promise.resolve({ ok: false, reason: 'invalid' })),
      announceLinked: jest.fn(() => Promise.resolve()),
      setNotifyByTelegram: jest.fn(() => Promise.resolve()),
    };
    const dataSource = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        if (sql.includes('SELECT * FROM parent_telegram_links'))
          return Promise.resolve(parentLink ? [parentLink] : []);
        return Promise.resolve([]);
      }),
    };
    const telegram = {
      sendMessage: jest.fn(
        (chatId: number, text: string, extra: Record<string, unknown> = {}) => {
          sent.push({ chatId, text, extra });
          return Promise.resolve();
        },
      ),
      call: jest.fn(() => Promise.resolve({})),
      downloadFile: jest.fn(() => Promise.resolve(Buffer.from('jpeg'))),
    };
    bot = new ParentBotService(
      dataSource as never,
      telegram as never,
      { childrenOf: jest.fn(() => Promise.resolve(children)) } as never,
      {} as never,
      {
        getClient: () => ({
          set: jest.fn((key: string, value: string) => {
            if (key.startsWith('edavomat:bot:kbd-cleared'))
              return Promise.resolve(firstKeyboardClear ? 'OK' : null);
            store.set(key, value);
            return Promise.resolve('OK');
          }),
          del: jest.fn((key: string) => {
            store.delete(key);
            return Promise.resolve(1);
          }),
          get: jest.fn((key: string) =>
            Promise.resolve(store.get(key) ?? null),
          ),
          incr: jest.fn((key: string) => {
            const next = Number(store.get(key) ?? 0) + 1;
            store.set(key, String(next));
            return Promise.resolve(next);
          }),
          expire: jest.fn(() => Promise.resolve(1)),
        }),
      } as never,
      {} as never,
      staffLinks as never,
      faceStub as never,
    );
  });

  const buttons = (message: Sent) => {
    const markup = message.extra.reply_markup as
      { inline_keyboard?: Record<string, unknown>[][] } | undefined;
    return (markup?.inline_keyboard ?? []).flat();
  };

  it('yangi foydalanuvchi /start bosganda bitta xabar va ikki tugma ko‘radi: raqamni ulashish va kabinet', async () => {
    await bot.handle(message('/start'));
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toBe(BOT_FLOW.uz.welcome);
    const keyboard = (
      sent[0].extra.reply_markup as { keyboard: Record<string, unknown>[][] }
    ).keyboard.flat();
    expect(keyboard).toHaveLength(2);
    expect(keyboard[0].request_contact).toBe(true);
    expect(keyboard[1].text).toBe(BOT_FLOW.uz.cabinetBtn);
  });

  it('pastdagi «Kabinet» tugmasi (matn) kabinet tugmasini beradi', async () => {
    await bot.handle(message(BOT_FLOW.uz.cabinetBtn));
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffIntro);
    expect(buttons(sent[0]).some((b) => b.web_app)).toBe(true);
  });

  it('«Xodim / o‘quvchi» tugmasi kabinet (mini app) tugmasini beradi', async () => {
    await bot.handle(callback('role:staff'));
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffIntro);
    const web = buttons(sent[0]).find((b) => b.web_app);
    expect(web?.web_app).toEqual({ url: 'https://davomat.example.uz/tg' });
  });

  it('manzil https bo‘lmasa, xodimga sayt orqali ulash tushuntiriladi', async () => {
    staffLinks.cabinetUrl.mockReturnValue(null);
    await bot.handle(callback('role:staff'));
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffIntroNoUrl);
    expect(buttons(sent[0]).some((b) => b.web_app)).toBe(false);
  });

  it('ota-ona raqami topilmasa — tupik emas: faqat «Kabinet» tugmasi', async () => {
    await bot.handle(
      message('', { contact: { phone_number: '+998901234567', user_id: 77 } }),
    );
    expect(sent[0].text).toContain('farzand topilmadi');
    expect(sent[0].text).toContain(BOT_FLOW.uz.notFoundStaffHint.trim());
    const web = buttons(sent[0]).filter((b) => b.web_app);
    expect(web).toHaveLength(1);
    expect(buttons(sent[0])).toHaveLength(1);
  });

  const contact = () =>
    message('', { contact: { phone_number: '+998901234567', user_id: 77 } });

  it('raqam faqat xodimniki bo‘lsa — kabinet ulanadi, ota-ona xabari yo‘q', async () => {
    staffLinks.linkByPhone.mockResolvedValue({
      status: 'linked',
      name: 'Valiyev Ali',
      role: 'TEACHER',
    });
    await bot.handle(contact());
    expect(staffLinks.announceLinked).toHaveBeenCalledTimes(1);
    expect(sent.some((m) => m.text.includes('farzand topilmadi'))).toBe(false);
  });

  it('raqam ham ota-ona, ham xodimniki bo‘lsa — ikkalasi ham ulanadi', async () => {
    children = [{ personId: 1, firstName: 'Ali', lastName: 'Karimov' }];
    staffLinks.linkByPhone.mockResolvedValue({
      status: 'linked',
      name: 'Valiyev Ali',
      role: 'TEACHER',
    });
    await bot.handle(contact());
    expect(staffLinks.announceLinked).toHaveBeenCalledTimes(1);
    expect(
      queries.some((q) => q.includes('INSERT INTO parent_telegram_links')),
    ).toBe(true);
  });

  it('xodim hisobi parolsiz ulanmasa — login va parol tushuntiriladi, kabinet tugmasi bor', async () => {
    staffLinks.linkByPhone.mockResolvedValue({ status: 'needLogin' });
    await bot.handle(contact());
    expect(staffLinks.announceLinked).not.toHaveBeenCalled();
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffNeedLogin);
    expect(buttons(sent[0]).some((b) => b.web_app)).toBe(true);
  });

  it('ota-ona bo‘lib, xodim hisobi parol talab qilsa — ota-ona ulanadi va tushuntirish keladi', async () => {
    children = [{ personId: 1, firstName: 'Ali', lastName: 'Karimov' }];
    staffLinks.linkByPhone.mockResolvedValue({ status: 'needLogin' });
    await bot.handle(contact());
    expect(
      queries.some((q) => q.includes('INSERT INTO parent_telegram_links')),
    ).toBe(true);
    expect(sent.some((m) => m.text === BOT_FLOW.uz.staffNeedLogin)).toBe(true);
  });

  it('bloklangan deb belgilangan ota-ona botga yozsa, belgi olib tashlanadi', async () => {
    parentLink = {
      id: 5,
      phoneKey: '901234567',
      language: 'uz',
      blockedAt: new Date(),
    };
    await bot.handle(message('/start'));
    expect(queries.some((q) => q.includes('SET blockedAt = NULL'))).toBe(true);
  });

  it('boshqa odamning raqamini ulashish rad etiladi', async () => {
    await bot.handle(
      message('', { contact: { phone_number: '+998901234567', user_id: 1 } }),
    );
    expect(sent[0].text).toContain('o‘zingizning raqamingizni');
  });

  it('ulangan xodim /start bosganda o‘z roli va kabinet tugmasini ko‘radi', async () => {
    staff = {
      userId: 5,
      role: 'TEACHER',
      name: 'Karimov Aziz',
      notifyEnabled: true,
    };
    await bot.handle(message('/start'));
    expect(sent[0].text).toContain('Karimov Aziz');
    expect(sent[0].text).toContain(BOT_FLOW.uz.roles[5]);
    expect(buttons(sent[0]).some((b) => b.web_app)).toBe(true);
    expect(JSON.stringify(sent[0].extra)).not.toContain('request_contact');
  });

  it('xodim ota-onalarga mo‘ljallangan buyruqni bossa, tushuntirish oladi', async () => {
    staff = { userId: 5, role: 'TEACHER', name: 'A', notifyEnabled: true };
    await bot.handle(message('/davomat'));
    expect(sent[0].text).toBe(BOT_FLOW.uz.notParentCmd);
  });

  it('xodim /stop bosganda kabinet bildirishnomalari o‘chadi', async () => {
    staff = { userId: 5, role: 'TEACHER', name: 'A', notifyEnabled: true };
    await bot.handle(message('/stop'));
    expect(staffLinks.setNotifyByTelegram).toHaveBeenCalledWith(77, false);
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffStopped);
  });

  it('xodim sozlamalarida bildirishnomani yoqib-o‘chirish tugmasi bor', async () => {
    staff = { userId: 5, role: 'TEACHER', name: 'A', notifyEnabled: true };
    await bot.handle(message('/settings'));
    expect(sent[0].text).toBe(BOT_FLOW.uz.staffSettingsTitle);
    expect(buttons(sent[0]).map((b) => b.callback_data)).toEqual([
      'staff:toggle',
      'lang:pick',
    ]);
    await bot.handle(callback('staff:toggle'));
    expect(staffLinks.setNotifyByTelegram).toHaveBeenCalledWith(77, false);
  });

  it('noto‘g‘ri ulash kodi tanlangan tilda tushuntiriladi', async () => {
    await bot.handle(message('/start link_ABCD2345'));
    expect(sent[0].text).toBe(BOT_FLOW.uz.linkInvalid);
  });

  it('ota-ona ham xodim ham bo‘lsa, /start ikkala rolni ko‘rsatadi', async () => {
    parentLink = { id: 1, phoneKey: '901234567', language: 'uz' };
    children = [{ personId: 1, firstName: 'Ali', lastName: 'Valiyev' }];
    staff = {
      userId: 5,
      role: 'TEACHER',
      name: 'Karimov',
      notifyEnabled: true,
    };
    await bot.handle(message('/start'));
    expect(sent[0].text).toContain('1 ta farzand');
    expect(sent[0].text).toContain('Karimov');
  });
  it('ulangan foydalanuvchi /start bosganda eski klaviatura bir marta yopiladi', async () => {
    firstKeyboardClear = true;
    staffLinks.staffProfile.mockResolvedValue({
      userId: 1,
      role: 'TEACHER',
      name: 'Karimov Aziz',
      notifyEnabled: true,
    });
    await bot.handle(message('/start'));
    expect(JSON.stringify(sent[0].extra)).toContain('remove_keyboard');
    expect(sent[1].text).toContain('Karimov Aziz');
    firstKeyboardClear = false;
  });
  describe('farzandni rasm orqali qo‘shish', () => {
    const photo = () =>
      message('', { photo: [{ file_id: 'p1', file_size: 1000 }] });

    it('raqam topilmasa va yoqilgan bo‘lsa — rasm bilan qo‘shish taklif qilinadi', async () => {
      faceStub.enabled = true;
      await bot.handle(
        message('', {
          contact: { phone_number: '+998901234567', user_id: 77 },
        }),
      );
      expect(
        buttons(sent[sent.length - 1]).some(
          (b) => b.callback_data === 'face:start',
        ),
      ).toBe(true);
      expect(store.get('edavomat:bot:face-phone:77')).toBe('901234567');
    });

    it('o‘chiq bo‘lsa taklif qilinmaydi', async () => {
      await bot.handle(
        message('', {
          contact: { phone_number: '+998901234567', user_id: 77 },
        }),
      );
      expect(JSON.stringify(sent[sent.length - 1].extra)).not.toContain(
        'face:start',
      );
    });

    it('sana noto‘g‘ri bo‘lsa qayta so‘raydi; to‘g‘ri sanadan keyin rasm so‘raydi', async () => {
      faceStub.enabled = true;
      store.set('edavomat:bot:face-phone:77', '901234567');
      await bot.handle(callback('face:start'));
      expect(sent[0].text).toContain('15.03.2014');
      await bot.handle(message('kecha'));
      expect(sent[1].text).toContain('Sana noto‘g‘ri');
      await bot.handle(message('15.03.2014'));
      expect(sent[2].text).toContain('rasmini');
      expect(
        JSON.parse(store.get('edavomat:bot:face:77') ?? '{}'),
      ).toMatchObject({
        step: 'photo',
        date: '2014-03-15',
      });
    });

    it('mos o‘quvchi topilsa ota/ona so‘raladi, tanlangach raqam yoziladi va ulanadi', async () => {
      faceStub.enabled = true;
      store.set('edavomat:bot:face-phone:77', '901234567');
      faceStub.match.mockResolvedValue({
        status: 'MATCHED',
        personId: 9,
        name: 'Karimov Aziz',
        candidates: 3,
        best: 88,
        second: 41,
      });
      await bot.handle(callback('face:start'));
      await bot.handle(message('15.03.2014'));
      await bot.handle(photo());
      const asked = sent[sent.length - 1];
      expect(asked.text).toContain('Karimov Aziz');
      expect(buttons(asked).map((b) => b.callback_data)).toEqual([
        'facerel:FATHER',
        'facerel:MOTHER',
      ]);
      children = [{ personId: 9, firstName: 'Aziz', lastName: 'Karimov' }];
      await bot.handle(callback('facerel:MOTHER'));
      expect(faceStub.attachChild).toHaveBeenCalledWith(
        9,
        'MOTHER',
        '901234567',
        'FACE',
        null,
        null,
        expect.anything(),
      );
      expect(
        queries.some((q) => q.includes('INSERT INTO parent_telegram_links')),
      ).toBe(true);
    });

    it('mos kelmasa — ulanmaydi va urinish cheklanmaydi', async () => {
      faceStub.enabled = true;
      store.set('edavomat:bot:face-phone:77', '901234567');
      await bot.handle(callback('face:start'));
      await bot.handle(message('15.03.2014'));
      for (let i = 0; i < 8; i++) await bot.handle(photo());
      expect(
        sent.filter((m) => m.text.includes('Mos o‘quvchi topilmadi')),
      ).toHaveLength(8);
      expect(faceStub.attachChild).not.toHaveBeenCalled();
    });
    it('ishonchsiz natijada nomzodlar foiz bilan ko‘rsatiladi; tanlangach ota/ona so‘raladi', async () => {
      faceStub.enabled = true;
      store.set('edavomat:bot:face-phone:77', '901234567');
      faceStub.match.mockResolvedValue({
        status: 'NOT_MATCHED',
        candidates: 4,
        best: 41,
        second: 37,
        top: [
          { personId: 9, name: 'Karimov Aziz', className: '5-A', percent: 41 },
          {
            personId: 12,
            name: 'Valiyev Sardor',
            className: '5-B',
            percent: 37,
          },
        ],
      });
      await bot.handle(callback('face:start'));
      await bot.handle(message('15.03.2014'));
      await bot.handle(photo());
      const list = sent[sent.length - 1];
      const texts = buttons(list).map((b) => String(b.text));
      expect(texts[0]).toContain('Karimov Aziz');
      expect(texts[0]).toContain('41%');
      expect(buttons(list).map((b) => b.callback_data)).toEqual([
        'facepick:9',
        'facepick:12',
        'face:cancel',
      ]);
      await bot.handle(callback('facepick:12'));
      expect(faceStub.recordPick).toHaveBeenCalledWith(
        expect.objectContaining({ telegramUserId: 77 }),
        '2014-03-15',
        expect.objectContaining({ personId: 12 }),
      );
      const asked = sent[sent.length - 1];
      expect(asked.text).toContain('Valiyev Sardor');
      expect(buttons(asked).map((b) => b.callback_data)).toEqual([
        'facerel:FATHER',
        'facerel:MOTHER',
      ]);
    });

    it('ro‘yxatda bo‘lmagan o‘quvchini tanlab bo‘lmaydi', async () => {
      faceStub.enabled = true;
      store.set('edavomat:bot:face-phone:77', '901234567');
      faceStub.match.mockResolvedValue({
        status: 'NOT_MATCHED',
        candidates: 4,
        top: [
          { personId: 9, name: 'Karimov Aziz', className: null, percent: 41 },
        ],
      });
      await bot.handle(callback('face:start'));
      await bot.handle(message('15.03.2014'));
      await bot.handle(photo());
      await bot.handle(callback('facepick:777'));
      expect(faceStub.recordPick).not.toHaveBeenCalled();
      expect(faceStub.attachChild).not.toHaveBeenCalled();
    });
    describe('xodim ham ota-ona bo‘lsa', () => {
      const asStaff = () => {
        staff = {
          userId: 5,
          role: 'SUPER_ADMIN',
          name: 'Voxidov Diyorbek',
          notifyEnabled: true,
        };
      };

      it('rasm orqali ulash yoqilgan: bosh xabarda «Farzand qo‘shish» tugmasi bor', async () => {
        asStaff();
        faceStub.enabled = true;
        await bot.handle(message('/start'));
        expect(
          buttons(sent[0]).some((b) => b.callback_data === 'face:start'),
        ).toBe(true);
      });

      it('yoqilmagan bo‘lsa «Men ota-onaman» tugmasi (raqamni ulashish) bor', async () => {
        asStaff();
        await bot.handle(message('/start'));
        expect(
          buttons(sent[0]).some((b) => b.callback_data === 'role:parent'),
        ).toBe(true);
      });

      it('/farzand xodim uchun ham ishlaydi: raqam ma’lum bo‘lmasa avval raqam so‘raladi', async () => {
        asStaff();
        faceStub.enabled = true;
        await bot.handle(message('/farzand'));
        expect(
          sent.some((m) => m.text.includes('Avval telefon raqamingizni')),
        ).toBe(true);
        expect(sent.some((m) => m.text.includes('ota-onalar uchun'))).toBe(
          false,
        );
      });

      it('/davomat hamon faqat ota-onalar uchun', async () => {
        asStaff();
        await bot.handle(message('/davomat'));
        expect(sent[0].text).toContain('ota-onalar uchun');
      });
    });
  });
});
