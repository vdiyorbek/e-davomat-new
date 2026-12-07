import { BadRequestException } from '@nestjs/common';

import {
  detectAttachment,
  validateAttachment,
} from './parent-broadcast-attachment';

const pad = (head: Buffer, total = 64) =>
  Buffer.concat([head, Buffer.alloc(Math.max(0, total - head.length))]);

describe('broadcast attachment', () => {
  it('fayl turini baytlardan aniqlaydi', () => {
    expect(
      detectAttachment(pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0])))?.kind,
    ).toBe('photo');
    expect(detectAttachment(pad(Buffer.from('%PDF-1.7')))?.mime).toBe(
      'application/pdf',
    );
    expect(
      detectAttachment(
        pad(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmp42')])),
      )?.kind,
    ).toBe('video');
    expect(
      detectAttachment(
        pad(
          Buffer.concat([
            Buffer.from('RIFF'),
            Buffer.alloc(4),
            Buffer.from('WEBP'),
          ]),
        ),
      )?.ext,
    ).toBe('webp');
  });

  it('kengaytmasi to‘g‘ri, lekin mazmuni boshqa fayl (exe/html) rad etiladi', () => {
    expect(() => validateAttachment(pad(Buffer.from('MZ\x90\x00')))).toThrow(
      BadRequestException,
    );
    expect(() =>
      validateAttachment(pad(Buffer.from('<html><script>'))),
    ).toThrow(BadRequestException);
  });

  it('rasm 10 MB, PDF 20 MB dan oshsa rad etiladi', () => {
    const photo = pad(Buffer.from([0xff, 0xd8, 0xff]), 10 * 1024 * 1024 + 1);
    expect(() => validateAttachment(photo)).toThrow(/10 MB/);
    const pdf = pad(Buffer.from('%PDF-1.4'), 20 * 1024 * 1024 + 1);
    expect(() => validateAttachment(pdf)).toThrow(/20 MB/);
  });
});
