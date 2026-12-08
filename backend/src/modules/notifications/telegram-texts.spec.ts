import {
  notificationPath,
  notifyLanguage,
  renderNotification,
  storedLanguage,
} from './telegram-texts';

describe('Telegram bildirishnoma matni', () => {
  it('ariza yuborilganda ism, sinf va sanalarni chiqaradi', () => {
    const text = renderNotification(
      'EXCUSE_SUBMITTED',
      {
        by: 'Karimov A.',
        student: 'Ali Valiyev',
        className: '5A',
        from: '2026-11-20',
        to: '2026-11-21',
      },
      'uz',
    );
    expect(text).toContain('Ali Valiyev');
    expect(text).toContain('5A');
    expect(text).toContain('20.11.2026 — 21.11.2026');
  });

  it('HTML belgilarini xavfsiz qiladi', () => {
    const text = renderNotification(
      'ANNOUNCEMENT',
      { title: '<b>x</b> & y', body: '<script>', sender: 'A' },
      'uz',
    );
    expect(text).not.toContain('<script>');
    expect(text).toContain('&lt;b&gt;x&lt;/b&gt; &amp; y');
  });

  it('tizim holati nomlarini tilga qarab tarjima qiladi', () => {
    expect(
      renderNotification(
        'SYSTEM_ALERT',
        { check: 'disk', status: 'crit' },
        'ru',
      ),
    ).toContain('Место на диске');
    expect(
      renderNotification(
        'SYSTEM_ALERT',
        { check: 'disk', status: 'crit' },
        'en',
      ),
    ).toContain('Disk space');
  });

  it('avto-yuklash to‘xtab qolganda terminal, soni va soatlarni chiqaradi (uz/ru/en)', () => {
    const payload = { terminal: 'Kirish <1>', count: 7, hours: 24 };

    const uz = renderNotification('AUTO_SYNC_STALLED', payload, 'uz');
    expect(uz).toContain('<b>Kirish &lt;1&gt;</b>');
    expect(uz).toContain('7 ta shaxs');
    expect(uz).toContain('24 soatdan beri');

    const ru = renderNotification('AUTO_SYNC_STALLED', payload, 'ru');
    expect(ru).toContain('<b>Kirish &lt;1&gt;</b>');
    expect(ru).toContain('24 ч.');
    expect(ru).toContain('7 чел.');

    const en = renderNotification('AUTO_SYNC_STALLED', payload, 'en');
    expect(en).toContain('<b>Kirish &lt;1&gt;</b>');
    expect(en).toContain('7 people');
    expect(en).toContain('24 hours');
  });

  it('avto-yuklash bildirishnomasi yuklash tarixi sahifasiga olib boradi', () => {
    expect(notificationPath('AUTO_SYNC_STALLED', {})).toBe(
      '/terminals/sync-history?tab=persons',
    );
  });

  it('noma’lum turni yubormaydi', () => {
    expect(renderNotification('UNKNOWN', {}, 'uz')).toBeNull();
  });

  it('kk/ky/tg ruscha, noma’lum til o‘zbekcha yuboriladi', () => {
    expect(notifyLanguage('kk')).toBe('ru');
    expect(notifyLanguage('tg')).toBe('ru');
    expect(notifyLanguage('en')).toBe('en');
    expect(notifyLanguage('de')).toBe('uz');
    expect(storedLanguage('ru-RU')).toBe('ru');
    expect(storedLanguage(undefined)).toBe('uz');
  });

  it('havola faqat sayt ichidagi yo‘lga olib boradi', () => {
    expect(notificationPath('ANNOUNCEMENT', { linkPath: '/homeroom' })).toBe(
      '/homeroom',
    );
    expect(
      notificationPath('ANNOUNCEMENT', { linkPath: '//evil.example' }),
    ).toBe('/');
    expect(
      notificationPath('ANNOUNCEMENT', { linkPath: 'https://evil.example' }),
    ).toBe('/');
    expect(notificationPath('EXPORT_READY', {})).toBe(
      '/attendance/students?exports=1',
    );
  });
});
