/**
 * Ommaviy xabar Telegramga qanday tuzilishda yuboriladi: ota-onalarga yuboruvchi (`ParentSenderService`)
 * va administratorning «o‘zimga sinov» yuborishi shu bitta joydan foydalanadi, shuning uchun sinovda
 * ko‘rinadigan xabar ota-onaga boradigan xabar bilan bir xil bo‘ladi.
 */

/** Telegram: rasm/video/hujjat izohi ko‘pi bilan 1024 belgi. */
export const CAPTION_LIMIT = 1024;

/** `sendMessage` qo‘shimcha maydonlari: tugma va forward/nusxa olish taqiqi. */
export function messageExtra(
  markup: Record<string, unknown> | undefined,
  protect: boolean,
): Record<string, unknown> {
  return {
    ...(markup ? { reply_markup: markup } : {}),
    ...(protect ? { protect_content: true } : {}),
  };
}

export interface AttachmentLayout {
  /** Matn fayl izohiga sig‘adi: tugma ham fayl bilan birga ketadi. */
  inCaption: boolean;
  /** `TelegramApiService.sendMedia` parametrlari. */
  media: {
    caption?: string;
    filename: string;
    mime: string;
    replyMarkup?: Record<string, unknown>;
    protectContent: boolean;
  };
  /** Izohga sig‘masa: fayldan keyin alohida xabar sifatida yuboriladigan matn (tugma shu xabarda). */
  followUp: { text: string; extra: Record<string, unknown> } | null;
}

/** Fayli bor xabar: matn izohda yoki (uzun bo‘lsa) fayldan keyin alohida xabarda ketadi. */
export function layoutWithAttachment(
  text: string,
  markup: Record<string, unknown> | undefined,
  protect: boolean,
  file: { name: string; mime: string },
): AttachmentLayout {
  const inCaption = text.length <= CAPTION_LIMIT;
  return {
    inCaption,
    media: {
      caption: inCaption ? text : undefined,
      filename: file.name,
      mime: file.mime,
      replyMarkup: inCaption ? markup : undefined,
      protectContent: protect,
    },
    followUp: inCaption ? null : { text, extra: messageExtra(markup, protect) },
  };
}
