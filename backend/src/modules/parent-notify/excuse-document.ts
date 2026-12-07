import { BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

export const MAX_EXCUSE_BYTES = 5 * 1024 * 1024;

/**
 * Ota-ona yuborgan hujjat (PDF yoki rasm) ni PDF ga aylantiradi: ariza tizimi PDF saqlaydi.
 * Rasm (JPEG/PNG/WebP) bitta sahifali PDF ga joylanadi (yo‘nalishi to‘g‘rilanadi, 1800 px gacha kichraytiriladi).
 */
export async function excuseDocumentToPdf(
  buffer: Buffer,
  originalName: string,
): Promise<Express.Multer.File> {
  if (buffer.length === 0 || buffer.length > MAX_EXCUSE_BYTES)
    throw new BadRequestException('Fayl hajmi 5 MB dan oshmasligi kerak');
  const name = originalName.split(/[\\/]/).pop()?.slice(0, 200) || 'ariza';
  let pdf: Buffer;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    pdf = buffer;
  } else {
    let jpeg: Buffer;
    let width: number;
    let height: number;
    try {
      const out = await sharp(buffer, { failOn: 'error' })
        .rotate()
        .resize({
          width: 1800,
          height: 1800,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 82 })
        .toBuffer({ resolveWithObject: true });
      jpeg = out.data;
      width = out.info.width;
      height = out.info.height;
    } catch {
      throw new BadRequestException(
        'Faqat rasm (JPG, PNG, WebP) yoki PDF qabul qilinadi',
      );
    }
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(jpeg);
    const page = doc.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
    pdf = Buffer.from(await doc.save());
  }
  const base = name.replace(/\.[^.]+$/, '') || 'ariza';
  return {
    buffer: pdf,
    size: pdf.length,
    mimetype: 'application/pdf',
    originalname: `${base}.pdf`,
  } as Express.Multer.File;
}
