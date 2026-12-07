import { BadRequestException } from '@nestjs/common';

export type AttachmentKind = 'photo' | 'video' | 'document';

export interface BroadcastAttachment {
  kind: AttachmentKind;
  /** uploads/broadcasts ichidagi fayl nomi. */
  file: string;
  name: string;
  mime: string;
  size: number;
  /** Telegram birinchi yuklashdan keyin beradigan id — keyingi yuborishlarda qayta yuklanmaydi. */
  fileId?: string;
}

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024; // Telegram Bot API yuklash chegarasi
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export const BROADCAST_UPLOAD_DIR = ['uploads', 'broadcasts'] as const;

interface Detected {
  kind: AttachmentKind;
  mime: string;
  ext: string;
}

/** Fayl turi kengaytmaga emas, haqiqiy baytlarga qarab aniqlanadi. */
export function detectAttachment(buffer: Buffer): Detected | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return { kind: 'photo', mime: 'image/jpeg', ext: 'jpg' };
  if (
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return { kind: 'photo', mime: 'image/png', ext: 'png' };
  if (
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP'
  )
    return { kind: 'photo', mime: 'image/webp', ext: 'webp' };
  if (buffer.toString('latin1', 4, 8) === 'ftyp')
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  if (buffer.toString('latin1', 0, 5) === '%PDF-')
    return { kind: 'document', mime: 'application/pdf', ext: 'pdf' };
  return null;
}

export function validateAttachment(buffer: Buffer): Detected {
  if (buffer.length > MAX_ATTACHMENT_BYTES)
    throw new BadRequestException('Fayl 50 MB dan oshmasligi kerak');
  const detected = detectAttachment(buffer);
  if (!detected)
    throw new BadRequestException(
      'Fayl turi qo‘llab-quvvatlanmaydi (JPG, PNG, WEBP rasm, MP4 video yoki PDF)',
    );
  if (detected.kind === 'photo' && buffer.length > MAX_PHOTO_BYTES)
    throw new BadRequestException('Rasm 10 MB dan oshmasligi kerak');
  if (detected.kind === 'document' && buffer.length > MAX_DOCUMENT_BYTES)
    throw new BadRequestException('PDF 20 MB dan oshmasligi kerak');
  return detected;
}
