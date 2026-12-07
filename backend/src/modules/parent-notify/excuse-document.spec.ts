import sharp from 'sharp';

import { excuseDocumentToPdf } from './excuse-document';

describe('excuseDocumentToPdf', () => {
  it('rasmni PDF ga aylantiradi', async () => {
    const png = await sharp({
      create: {
        width: 300,
        height: 200,
        channels: 3,
        background: { r: 200, g: 30, b: 30 },
      },
    })
      .png()
      .toBuffer();
    const result = await excuseDocumentToPdf(png, 'spravka.png');
    expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(result.originalname).toBe('spravka.pdf');
    expect(result.mimetype).toBe('application/pdf');
  });

  it('PDF ni o‘zgartirmaydi', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    const result = await excuseDocumentToPdf(pdf, 'a.pdf');
    expect(result.buffer).toBe(pdf);
  });

  it('rasm ham, PDF ham bo‘lmagan faylni rad etadi', async () => {
    await expect(
      excuseDocumentToPdf(Buffer.from('salom dunyo'), 'x.txt'),
    ).rejects.toThrow('rasm');
  });

  it('5 MB dan katta faylni rad etadi', async () => {
    await expect(
      excuseDocumentToPdf(Buffer.alloc(5 * 1024 * 1024 + 1), 'x.pdf'),
    ).rejects.toThrow('5 MB');
  });
});
