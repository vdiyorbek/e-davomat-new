import { BadRequestException } from '@nestjs/common';

import { buttonMarkup, parseButton } from './parent-broadcast-button';

describe('parseButton', () => {
  it('returns null when no button is given', () => {
    expect(parseButton(undefined)).toBeNull();
    expect(parseButton(null)).toBeNull();
    expect(parseButton('')).toBeNull();
  });

  it('accepts a cabinet button from a JSON string', () => {
    const result = parseButton(
      JSON.stringify({
        kind: 'CABINET',
        labels: { uz: ' Kabinet ', ru: 'Кабинет' },
      }),
    );
    expect(result).toEqual({
      kind: 'CABINET',
      url: undefined,
      labels: { uz: 'Kabinet', ru: 'Кабинет' },
    });
  });

  it('requires an https URL for URL buttons', () => {
    expect(() =>
      parseButton({ kind: 'URL', url: 'http://x.uz', labels: { uz: 'a' } }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseButton({
        kind: 'URL',
        url: 'javascript:alert(1)',
        labels: { uz: 'a' },
      }),
    ).toThrow(BadRequestException);
    expect(
      parseButton({
        kind: 'URL',
        url: 'https://school.uz',
        labels: { uz: 'Havola' },
      })?.url,
    ).toBe('https://school.uz');
  });

  it('requires an Uzbek label and limits its length', () => {
    expect(() =>
      parseButton({ kind: 'CABINET', labels: { ru: 'Кабинет' } }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseButton({ kind: 'CABINET', labels: { uz: 'x'.repeat(41) } }),
    ).toThrow(BadRequestException);
  });

  it('rejects unknown kinds and malformed JSON', () => {
    expect(() => parseButton({ kind: 'OTHER', labels: { uz: 'a' } })).toThrow(
      BadRequestException,
    );
    expect(() => parseButton('{bad')).toThrow(BadRequestException);
  });
});

describe('buttonMarkup', () => {
  const cabinet = {
    kind: 'CABINET' as const,
    labels: { uz: 'Kabinet', ru: 'Кабинет' },
  };

  it('uses the recipient language and falls back to Uzbek', () => {
    expect(buttonMarkup(cabinet, 'ru', 'https://x/parent')).toEqual({
      inline_keyboard: [
        [{ text: 'Кабинет', web_app: { url: 'https://x/parent' } }],
      ],
    });
    expect(buttonMarkup(cabinet, 'en', 'https://x/parent')).toEqual({
      inline_keyboard: [
        [{ text: 'Kabinet', web_app: { url: 'https://x/parent' } }],
      ],
    });
  });

  it('builds a plain URL button', () => {
    const url = {
      kind: 'URL' as const,
      url: 'https://school.uz',
      labels: { uz: 'Havola' },
    };
    expect(buttonMarkup(url, 'uz', '')).toEqual({
      inline_keyboard: [[{ text: 'Havola', url: 'https://school.uz' }]],
    });
  });

  it('returns undefined without a button', () => {
    expect(buttonMarkup(null, 'uz', '')).toBeUndefined();
  });
});
