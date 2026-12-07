import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Person, PersonGender } from '../persons/person.entity';
import { SchoolMembership } from '../school-memberships/school-membership.entity';
import { FaceAiService } from './faceai.service';
import { TerminalBrand } from './enums/terminal-brand.enum';
import { Terminal } from './terminal.entity';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 300;
const CONCURRENCY = 3;
const MAX_REPORTED_ERRORS = 30;

export interface FaceAiSyncReport {
  terminalId: number;
  /** Shu so‘rovda ko‘rilgan shaxslar soni. */
  processed: number;
  added: number;
  failed: number;
  skippedNoPhoto: number;
  /** Maktabdagi rasmi bor jami faol shaxslar. */
  totalCandidates: number;
  /** Keyingi paket uchun offset; null — hammasi ko‘rib chiqildi. */
  nextOffset: number | null;
  errors: Array<{ personId: number; pnfl: string; message: string }>;
}

/** Kamera `username` maydoni 32 bayt: UTF-8 belgilarni kesmasdan qisqartiradi. */
export function truncateUtf8(value: string, maxBytes: number): string {
  let result = '';
  for (const char of value) {
    if (Buffer.byteLength(result + char, 'utf8') > maxBytes) break;
    result += char;
  }
  return result;
}

@Injectable()
export class FaceAiSyncService {
  constructor(
    @InjectRepository(Terminal)
    private readonly terminals: Repository<Terminal>,
    @InjectRepository(SchoolMembership)
    private readonly memberships: Repository<SchoolMembership>,
    @InjectRepository(Person)
    private readonly persons: Repository<Person>,
    private readonly faceAi: FaceAiService,
  ) {}

  /** Faol FaceAI terminalini qaytaradi; boshqa turdagi/nofaol bo‘lsa xato tashlaydi. */
  async faceAiTerminal(id: number): Promise<Terminal> {
    const terminal = await this.terminals.findOneBy({ id });
    if (!terminal) throw new NotFoundException('Terminal topilmadi');
    if (terminal.brand !== TerminalBrand.FACEAI) {
      throw new BadRequestException('Bu terminal FaceAI kamerasi emas');
    }
    if (!terminal.isActive || terminal.archivedAt) {
      throw new BadRequestException('Terminal nofaol yoki arxivlangan');
    }
    return terminal;
  }

  /** Maktabdagi faol shaxslar va ulardan rasmi borlari (kameraga yuklash mumkin bo‘lganlar). */
  async overview(id: number) {
    const terminal = await this.faceAiTerminal(id);
    const [row] = await this.memberships
      .createQueryBuilder('m')
      .innerJoin('m.person', 'p')
      .select('COUNT(DISTINCT p.id)', 'total')
      .addSelect(
        'COUNT(DISTINCT CASE WHEN p.photoUrl IS NOT NULL THEN p.id END)',
        'withPhoto',
      )
      .where('m.schoolId = :schoolId', { schoolId: terminal.schoolId })
      .andWhere('(m.endDate IS NULL OR m.endDate >= CURDATE())')
      .getRawMany<{ total: string; withPhoto: string }>();
    return {
      schoolPersons: Number(row?.total ?? 0),
      withPhoto: Number(row?.withPhoto ?? 0),
    };
  }

  /** Shu kameradan kelgan bugungi o‘tishlar soni va oxirgi hodisalar. */
  async recentEvents(id: number, limit = 20) {
    await this.faceAiTerminal(id);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const get = (type: string) =>
      parts.find((part) => part.type === type)?.value ?? '';
    const todayStart = new Date(
      `${get('year')}-${get('month')}-${get('day')}T00:00:00+05:00`,
    );

    const [[today], rows] = await Promise.all([
      this.terminals.manager.query<Array<{ count: string }>[]>(
        'SELECT COUNT(*) AS count FROM attendance_events WHERE terminalId = ? AND eventAt >= ?',
        [id, todayStart],
      ),
      this.terminals.manager.query<
        Array<{
          id: string;
          eventAt: Date;
          direction: string;
          pnfl: string;
          firstName: string | null;
          lastName: string | null;
        }>
      >(
        `SELECT e.id, e.eventAt, e.direction, e.pnfl, p.firstName, p.lastName
           FROM attendance_events e
           LEFT JOIN persons p ON p.pnfl = e.pnfl
          WHERE e.terminalId = ?
          ORDER BY e.eventAt DESC
          LIMIT ?`,
        [id, Math.min(50, Math.max(1, limit))],
      ),
    ]);

    return {
      todayCount: Number((today as unknown as { count: string })?.count ?? 0),
      events: rows.map((row) => ({
        id: String(row.id),
        eventAt: row.eventAt,
        direction: row.direction,
        pnfl: row.pnfl,
        name: [row.lastName, row.firstName].filter(Boolean).join(' ') || null,
      })),
    };
  }

  /**
   * Kamera ulanishini sinaydi (yengil `GET /device/info/mac`), undagi shaxslar sonini va kameradan
   * oxirgi kelgan signal (push/heartbeat) vaqtini qaytaradi. API javob bermasa ham, signal
   * yaqinda kelgan bo‘lsa, kamera tirik ekanini ko‘rsatadi.
   */
  async status(id: number) {
    const terminal = await this.faceAiTerminal(id);
    const checkedAt = new Date().toISOString();
    const signal = {
      lastReceivedAt: terminal.pushLastReceivedAt,
      lastEventAt: terminal.pushLastEventAt,
    };
    try {
      const ping = await this.faceAi.ping(terminal);
      const personsOnCamera =
        ping.personsOnCamera ??
        (await this.faceAi.getTotalCount(terminal).catch(() => null));
      return {
        terminalId: id,
        reachable: true,
        personsOnCamera,
        mac: ping.mac,
        via: ping.via,
        checkedAt,
        ...signal,
      };
    } catch (error: unknown) {
      return {
        terminalId: id,
        reachable: false,
        personsOnCamera: null,
        mac: null,
        via: null,
        error: error instanceof Error ? error.message : 'Noma’lum xatolik',
        checkedAt,
        ...signal,
      };
    }
  }

  /** Faqat-o‘qish so‘rovlari bilan kamera nimaga javob berishini tekshiradi (port, GET/POST, tanasiz/tanali). */
  async diagnose(id: number) {
    const terminal = await this.faceAiTerminal(id);
    return this.faceAi.diagnose(terminal);
  }

  /** Bitta shaxsni kameraga yozadi. Rasm bo‘lmasa `false` (yozilmadi). */
  private async pushPerson(
    terminal: Terminal,
    person: Person,
  ): Promise<boolean> {
    const photo = await this.faceAi.readPersonPhoto(person.photoUrl);
    if (!photo) return false;
    await this.faceAi.upsertPerson(terminal, {
      faceId: person.pnfl,
      name: truncateUtf8(`${person.lastName} ${person.firstName}`, 31),
      photo,
      sex: person.gender === PersonGender.FEMALE ? 2 : 1,
    });
    return true;
  }

  /**
   * Ommaviy amallar navbati uchun: bitta shaxsni kameraga yuklaydi.
   * `NO_PHOTO` — rasm yo‘q (o‘tkazib yuboriladi); xatoda istisno tashlaydi.
   */
  async syncPerson(
    terminalId: number,
    personId: number,
  ): Promise<'SYNCED' | 'NO_PHOTO'> {
    const terminal = await this.faceAiTerminal(terminalId);
    const person = await this.persons.findOneBy({ id: personId });
    if (!person || person.deletedAt) {
      throw new NotFoundException('Shaxs topilmadi');
    }
    return (await this.pushPerson(terminal, person)) ? 'SYNCED' : 'NO_PHOTO';
  }

  /**
   * Maktabning faol o‘quvchi/o‘qituvchilarini kameraga yuklaydi.
   * `faceId` = PNFL: kamera push qilganda shu ID bilan davomat yoziladi.
   */
  async sync(
    id: number,
    options: { personIds?: number[]; offset?: number; limit?: number },
  ): Promise<FaceAiSyncReport> {
    const terminal = await this.faceAiTerminal(id);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, options.limit ?? DEFAULT_LIMIT),
    );
    const offset = Math.max(0, options.offset ?? 0);

    const query = this.memberships
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.person', 'p')
      .where('m.schoolId = :schoolId', { schoolId: terminal.schoolId })
      .andWhere('(m.endDate IS NULL OR m.endDate >= CURDATE())')
      .andWhere('p.photoUrl IS NOT NULL');

    if (options.personIds?.length) {
      query.andWhere('p.id IN (:...ids)', { ids: options.personIds });
    }

    const totalCandidates = await query.getCount();
    const rows = await query
      .orderBy('p.id', 'ASC')
      .skip(offset)
      .take(limit)
      .getMany();

    const report: FaceAiSyncReport = {
      terminalId: id,
      processed: rows.length,
      added: 0,
      failed: 0,
      skippedNoPhoto: 0,
      totalCandidates,
      nextOffset:
        offset + rows.length < totalCandidates ? offset + rows.length : null,
      errors: [],
    };

    const queue = [...rows];
    const fail = (personId: number, pnfl: string, message: string) => {
      report.failed++;
      if (report.errors.length < MAX_REPORTED_ERRORS) {
        report.errors.push({ personId, pnfl, message });
      }
    };

    const worker = async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const person = row.person;
        try {
          if (await this.pushPerson(terminal, person)) report.added++;
          else report.skippedNoPhoto++;
        } catch (error: unknown) {
          fail(
            person.id,
            person.pnfl,
            error instanceof Error ? error.message : 'Noma’lum xatolik',
          );
        }
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    return report;
  }
}
