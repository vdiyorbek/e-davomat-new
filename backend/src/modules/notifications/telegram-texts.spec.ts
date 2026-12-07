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
