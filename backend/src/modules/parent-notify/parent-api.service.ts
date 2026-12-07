import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  AttendanceExcuseReason,
  AttendanceExcuseStatus,
} from '../attendance-excuses/attendance-excuse.entity';
import { AttendanceExcusesService } from '../attendance-excuses/attendance-excuses.service';

import { PersonPhotosService } from '../persons/person-photos.service';
import { DailyAttendanceReadService } from '../daily-attendance/daily-attendance-read.service';
import { DailyAttendancePersonService } from '../daily-attendance/daily-attendance-person.service';
import { MembershipType } from '../school-memberships/school-membership.entity';
import { RedisService } from '../../redis/redis.service';
import { excuseDocumentToPdf } from './excuse-document';
import { FaceMatchService } from './face-match.service';
import { ParentFeedbackService } from './parent-feedback.service';
import type { FaceCandidate } from './face-match.service';
import { INTERNAL_USER } from './internal-user';
import { ParentBillingService } from './parent-billing.service';
import { ParentClickService } from './parent-click.service';
import { ParentNotifyService, tashkentParts } from './parent-notify.service';
import { isParentLanguage } from './parent-texts';
import type { ParentLink } from './telegram-init-data.guard';
import { str } from './str';

type Row = Record<string, unknown>;

function daysInMonth(month: string): { from: string; to: string } {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, '0')}`,
  };
}

/** Telegram Mini App uchun ota-ona API'si. Faqat o‘z farzandlari va faqat kerakli maydonlar. */
@Injectable()
export class ParentApiService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly parents: ParentNotifyService,
    private readonly attendance: DailyAttendancePersonService,
    private readonly photos: PersonPhotosService,
    private readonly dailyRead: DailyAttendanceReadService,
    private readonly billing: ParentBillingService,
    private readonly excuses: AttendanceExcusesService,
    private readonly click: ParentClickService,
    private readonly face: FaceMatchService,
    private readonly redis: RedisService,
    private readonly feedback: ParentFeedbackService,
  ) {}

  async me(link: ParentLink) {
    const children = await this.parents.childrenOf(link.phoneKey);
    const billing = await this.billing.status(link.id);
    return {
      about: await this.billing.about(),
      faceLink: this.face.enabled,
      feedbackUnseen: await this.feedback.unseenCount(link.id),
      billing: {
        enabled: billing.enabled,
        active: billing.active,
        until: billing.until ? billing.until.toISOString() : null,
        used: billing.used,
        limit: billing.limit,
        monthPrice: billing.monthPrice,
        yearPrice: billing.yearPrice,
        click: billing.click,
      },
      language: link.language,
      today: tashkentParts(new Date()).date,
      preferences: {
        arrival: link.notifyArrival === 1,
        leave: link.notifyLeave === 1,
        absent: link.notifyAbsent === 1,
        excuse: link.notifyExcuse === 1,
        news: link.notifyNews !== 0,
      },
      children,
    };
  }

  async updateMe(
    link: ParentLink,
    body: {
      language?: unknown;
      arrival?: unknown;
      leave?: unknown;
      absent?: unknown;
      excuse?: unknown;
      news?: unknown;
    },
  ) {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (body.language !== undefined) {
      if (!isParentLanguage(body.language))
        throw new BadRequestException('Til noto‘g‘ri');
      sets.push('language = ?');
      params.push(body.language);
    }
    const flags: [keyof typeof body, string][] = [
      ['arrival', 'notifyArrival'],
      ['leave', 'notifyLeave'],
      ['absent', 'notifyAbsent'],
      ['excuse', 'notifyExcuse'],
      ['news', 'notifyNews'],
    ];
    for (const [key, column] of flags) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'boolean')
        throw new BadRequestException(
          `${String(key)} true/false bo‘lishi kerak`,
        );
      sets.push(`${column} = ?`);
      params.push(body[key] ? 1 : 0);
    }
    if (sets.length > 0) {
      await this.dataSource.query(
        `UPDATE parent_telegram_links SET ${sets.join(', ')} WHERE id = ?`,
        [...params, link.id],
      );
    }
    const [fresh]: ParentLink[] = await this.dataSource.query(
      'SELECT * FROM parent_telegram_links WHERE id = ?',
      [link.id],
    );
    return this.me(fresh ?? link);
  }

  /** Farzand profil rasmi (JPEG). Egalik tekshiriladi; rasm bo‘lmasa 404. */
  async photo(link: ParentLink, personId: number): Promise<Buffer> {
    await this.ownChild(link, personId);
    return this.photos.read(personId, INTERNAL_USER);
  }

  /**
   * Terminal rasmi (kirish/chiqish). Faqat maktab ruxsat bergan bo‘lsa va farzand
   * shu ota-onaga tegishli bo‘lsa beriladi; rasm bo‘lmasa 404.
   */
  async eventPhoto(
    link: ParentLink,
    personId: number,
    date: string,
    direction: string,
  ): Promise<Buffer> {
    const child = await this.ownChild(link, personId);
    if (!child.showEventPhotos)
      throw new ForbiddenException('Terminal rasmi ko‘rsatilmaydi');
    if (direction !== 'in' && direction !== 'out')
      throw new BadRequestException('Yo‘nalish in yoki out bo‘lishi kerak');
    const today = tashkentParts(new Date()).date;
    if (
      !/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) ||
      date > today
    )
      throw new BadRequestException('Sana noto‘g‘ri');
    const [person]: Row[] = await this.dataSource.query(
      'SELECT pnfl FROM persons WHERE id = ?',
      [personId],
    );
    const history = await this.attendance.history(
      {
        pnfl: str(person?.pnfl),
        membershipType: MembershipType.STUDENT,
        from: date,
        to: date,
      },
      INTERNAL_USER,
    );
    const day = history.days.find((item) => item.date === date);
    if (!day?.dailyId) throw new NotFoundException('Rasm topilmadi');
    return this.dailyRead.readPhoto(str(day.dailyId), direction, INTERNAL_USER);
  }

  /** Farzandning so‘nggi arizalari (ota-ona yuborgan va sinf rahbari/maktab kiritganlari), holati bilan. */
  async listExcuses(link: ParentLink, personId: number) {
    const child = await this.ownChild(link, personId);
    const rows = await this.excuses.listForPersons([personId], child.schoolId);
    return rows.slice(0, 20).map((row) => ({
      id: row.id,
      reason: row.reason,
      reasonNote: row.reasonNote,
      startDate: row.startDate,
      endDate: row.endDate,
      status: row.status,
      rejectionReason: row.rejectionReason ?? null,
      createdAt: row.createdAt,
    }));
  }

  /**
   * Ota-ona farzandi uchun «darsga bormaslik» arizasini yuboradi (PDF yoki rasm).
   * Ariza «ko‘rib chiqilmoqda» holatida saqlanadi; maktab administratori tasdiqlagach davomatga ta’sir qiladi.
   */
  async submitExcuse(
    link: ParentLink,
    personId: number,
    body: {
      reason?: unknown;
      startDate?: unknown;
      endDate?: unknown;
      note?: unknown;
    },
    file: { buffer: Buffer; originalname: string } | undefined,
  ) {
    const child = await this.ownChild(link, personId);
    if (!file?.buffer?.length)
      throw new BadRequestException('Ariza hujjatini (rasm yoki PDF) yuklang');
    const reason = body.reason;
    if (
      reason !== AttendanceExcuseReason.ILLNESS &&
      reason !== AttendanceExcuseReason.FAMILY &&
      reason !== AttendanceExcuseReason.OTHER
    )
      throw new BadRequestException('Sabab noto‘g‘ri');
    const isDay = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value);
    if (!isDay(body.startDate) || !isDay(body.endDate))
      throw new BadRequestException('Sana noto‘g‘ri');
    const today = tashkentParts(new Date()).date;
    const shift = (days: number): string => {
      const date = new Date(`${today}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    if (body.startDate < shift(-14))
      throw new BadRequestException(
        'Ariza 14 kundan oldingi sanalar uchun yuborilmaydi',
      );
    if (body.endDate < body.startDate)
      throw new BadRequestException(
        'Tugash sanasi boshlanish sanasidan oldin bo‘lmasligi kerak',
      );
    const spanDays =
      (new Date(`${body.endDate}T00:00:00Z`).getTime() -
        new Date(`${body.startDate}T00:00:00Z`).getTime()) /
      86_400_000;
    if (body.endDate > shift(60) || spanDays > 45)
      throw new BadRequestException('Ariza muddati juda uzoq');
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    // Suiiste’molga qarshi: bir ota-onaning ko‘rib chiqilmayotgan arizalari soni cheklangan.
    const [pending]: Row[] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM attendance_excuses WHERE submittedByLinkId = ? AND status = ?`,
      [link.id, AttendanceExcuseStatus.PENDING],
    );
    if (Number(pending?.total ?? 0) >= 5)
      throw new BadRequestException(
        'Ko‘rib chiqilayotgan arizalar ko‘p. Avval ular ko‘rib chiqilishini kuting.',
      );
    const document = await excuseDocumentToPdf(file.buffer, file.originalname);
    const created = await this.excuses.create(
      {
        personId,
        schoolId: child.schoolId,
        membershipType: MembershipType.STUDENT,
        reason,
        reasonNote: note || undefined,
        startDate: body.startDate,
        endDate: body.endDate,
      },
      document,
      INTERNAL_USER,
      { pending: true, submittedByLinkId: link.id },
    );
    return {
      id: created.id,
      status: created.status,
      startDate: created.startDate,
      endDate: created.endDate,
    };
  }

  private async ownChild(link: ParentLink, personId: number) {
    const child = (await this.parents.childrenOf(link.phoneKey)).find(
      (item) => item.personId === personId,
    );
    if (!child)
      throw new ForbiddenException('Bu farzand sizga biriktirilmagan');
    return child;
  }

  /** Oylik davomat tarixi (`YYYY-MM`, standart — joriy oy). Rasm havolalari berilmaydi. */
  async monthAttendance(
    link: ParentLink,
    personId: number,
    monthParam?: string,
  ) {
    const child = await this.ownChild(link, personId);
    const today = tashkentParts(new Date()).date;
    const month =
      monthParam && /^20\d{2}-(0[1-9]|1[0-2])$/.test(monthParam)
        ? monthParam
        : today.slice(0, 7);
    if (month > today.slice(0, 7))
      throw new BadRequestException('Kelajak oyi uchun ma’lumot yo‘q');
    const range = daysInMonth(month);
    const to = range.to > today ? today : range.to;

    const [person]: Row[] = await this.dataSource.query(
      'SELECT pnfl FROM persons WHERE id = ?',
      [personId],
    );
    const history = await this.attendance.history(
      {
        pnfl: str(person?.pnfl),
        membershipType: MembershipType.STUDENT,
        from: range.from,
        to,
      },
      INTERNAL_USER,
    );
    return {
      month,
      child,
      stats: history.stats,
      days: history.days.map((day) => ({
        date: day.date,
        status: day.status,
        firstInTime: day.firstInTime
          ? new Date(day.firstInTime).toISOString()
          : null,
        lastOutTime: day.lastOutTime
          ? new Date(day.lastOutTime).toISOString()
          : null,
        hasInPhoto: child.showEventPhotos && day.firstInUrl !== null,
        hasOutPhoto: child.showEventPhotos && day.lastOutUrl !== null,
        excuse: day.excuse ? { reason: day.excuse.reason } : null,
        expectedStart: day.expectedStart,
        lateMinutes: day.isLate ? day.lateMinutes : null,
      })),
      late: history.late,
    };
  }

  /**
   * Bugungi holat — barcha farzandlar uchun bitta so‘rovda (bosh ekran va farzand tanlagich uchun;
   * butun oyni yuklamaydi).
   */
  async today(link: ParentLink) {
    const children = await this.parents.childrenOf(link.phoneKey);
    const today = tashkentParts(new Date()).date;
    if (children.length === 0) return { today, items: [] };

    const persons: Row[] = await this.dataSource.query(
      `SELECT id, pnfl FROM persons WHERE id IN (${children.map(() => '?').join(',')})`,
      children.map((child) => child.personId),
    );
    const pnflOf = new Map(
      persons.map((row) => [Number(row.id), str(row.pnfl)]),
    );

    const items = await Promise.all(
      children.map(async (child) => {
        const history = await this.attendance.history(
          {
            pnfl: pnflOf.get(child.personId) ?? '',
            membershipType: MembershipType.STUDENT,
            from: today,
            to: today,
          },
          INTERNAL_USER,
        );
        const day = history.days[0];
        return {
          personId: child.personId,
          status: day?.status ?? 'no_record',
          firstInTime: day?.firstInTime
            ? new Date(day.firstInTime).toISOString()
            : null,
          lastOutTime: day?.lastOutTime
            ? new Date(day.lastOutTime).toISOString()
            : null,
          hasInPhoto: Boolean(
            child.showEventPhotos && day && day.firstInUrl !== null,
          ),
          lateMinutes: day?.isLate ? day.lateMinutes : null,
        };
      }),
    );
    return { today, items };
  }

  /**
   * Ota-ona farzandni o‘z ro‘yxatidan chiqaradi: shu raqamga bu farzand haqida xabar kelmaydi va Mini App'da ko‘rinmaydi.
   * Maktabdagi ota-ona yozuvi o‘zgarmaydi; kerak bo‘lsa qaytariladi.
   */
  async removeChild(link: ParentLink, personId: number) {
    await this.ownChild(link, personId);
    await this.dataSource.query(
      'INSERT IGNORE INTO parent_hidden_children (phoneKey, personId) VALUES (?, ?)',
      [link.phoneKey, personId],
    );
    await this.dataSource
      .query(
        "INSERT INTO parent_child_audit (phoneKey, personId, action, source) VALUES (?, ?, 'HIDE', 'PARENT')",
        [link.phoneKey, personId],
      )
      .catch(() => undefined);
    return { removed: true };
  }

  // ───────────────────────── farzandni rasm orqali qo‘shish (Mini App) ─────────────────────────

  private faceKey(link: ParentLink): string {
    return `edavomat:app:face:${link.id}`;
  }

  /**
   * 1-qadam: rasm va tug‘ilgan sana bo‘yicha qidirish. Natija va tanlash mumkin bo‘lgan nomzodlar Redis'da 15 daqiqa
   * saqlanadi — 2-qadamda faqat shular tasdiqlanishi mumkin. Ota-ona raqami ulanishdan olinadi (Telegram tasdiqlagan).
   */
  async faceSearch(
    link: ParentLink,
    body: { date?: unknown },
    file: { buffer: Buffer } | undefined,
  ) {
    if (!this.face.enabled)
      throw new ForbiddenException('Rasm orqali qo‘shish yoqilmagan');
    const date = typeof body.date === 'string' ? body.date : '';
    if (!/^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date))
      throw new BadRequestException('Tug‘ilgan sana noto‘g‘ri');
    if (!file?.buffer?.length)
      throw new BadRequestException('Farzandingiz rasmini yuklang');
    const result = await this.face.match(file.buffer, date, {
      telegramUserId: link.telegramUserId,
      phoneKey: link.phoneKey,
    });
    const state: {
      date: string;
      matched?: FaceCandidate;
      candidates?: FaceCandidate[];
    } = { date };
    if (result.status === 'MATCHED' && result.personId) {
      state.matched = {
        personId: result.personId,
        name: result.name ?? '',
        className: null,
        percent: result.best ?? 0,
      };
    } else if (result.top && result.top.length > 0) {
      state.candidates = result.top;
    }
    if (state.matched || state.candidates)
      await this.redis
        .getClient()
        .set(this.faceKey(link), JSON.stringify(state), 'EX', 900);
    return {
      status: result.status,
      matched: state.matched
        ? { personId: state.matched.personId, name: state.matched.name }
        : null,
      candidates: state.candidates ?? [],
    };
  }

  /** 2-qadam: topilgan yoki ro‘yxatdan tanlangan farzandni ota/ona sifatida qo‘shadi. */
  async faceConfirm(
    link: ParentLink,
    body: { personId?: unknown; relation?: unknown },
  ) {
    const personId = Number(body.personId);
    const relation = body.relation === 'MOTHER' ? 'MOTHER' : 'FATHER';
    const raw = await this.redis.getClient().get(this.faceKey(link));
    if (!raw || !Number.isInteger(personId))
      throw new BadRequestException(
        'Qidiruv muddati tugadi. Rasmni qayta yuboring.',
      );
    const state = JSON.parse(raw) as {
      date: string;
      matched?: FaceCandidate;
      candidates?: FaceCandidate[];
    };
    const picked = state.candidates?.find((item) => item.personId === personId);
    if (state.matched?.personId !== personId && !picked)
      throw new ForbiddenException('Bu o‘quvchini tanlab bo‘lmaydi');
    if (picked)
      await this.face.recordPick(
        { telegramUserId: link.telegramUserId, phoneKey: link.phoneKey },
        state.date,
        picked,
      );
    await this.redis.getClient().del(this.faceKey(link));
    const outcome = await this.face.attachChild(
      personId,
      relation,
      link.phoneKey,
      picked ? 'FACE_PICK' : 'FACE',
      null,
      null,
      {
        requester: {
          telegramUserId: Number(link.telegramUserId),
          chatId:
            link.chatId === null || link.chatId === undefined
              ? null
              : Number(link.chatId),
        },
      },
    );
    if (outcome === 'OCCUPIED')
      throw new BadRequestException(
        'Bu o‘quvchi uchun maktabda boshqa ota-ona raqami kiritilgan. Maktabga murojaat qiling.',
      );
    if (outcome === 'PENDING') return { added: false, pending: true };
    return { added: true };
  }

  /** Takliflar va murojaatlar (faqat bosh administratorga boradi). */
  feedbackList(link: ParentLink) {
    return this.feedback.list(link);
  }

  feedbackCreate(
    link: ParentLink,
    body: { kind?: unknown; message?: unknown },
  ) {
    return this.feedback.create(link, body);
  }

  /** Ota-onaning o‘z to‘lovlari tarixi. */
  payments(link: ParentLink) {
    return this.billing.ownPayments(link.id);
  }

  /** Mini App’dan «Click orqali to‘lash»: Click to‘lov havolasi (QR uchun ham). */
  async clickLink(link: ParentLink, plan: unknown) {
    const result = await this.click.createPayLink(link.id, plan);
    return { url: result.url, amount: result.amount };
  }
}
