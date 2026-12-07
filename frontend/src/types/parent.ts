export interface ParentChild {
    personId: number;
    firstName: string;
    lastName: string;
    schoolId: number;
    schoolName: string;
    className: string | null;
    hasPhoto: boolean;
    showEventPhotos: boolean;
}

export interface ParentExcuse {
    id: number;
    reason: string;
    reasonNote: string | null;
    startDate: string;
    endDate: string;
    status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'CANCELLED';
    rejectionReason: string | null;
    createdAt: string;
}

export interface ParentAbout {
    company: string;
    inn: string;
    address: string;
    phone: string;
    email: string;
    site: string;
    text: string;
    support: string;
}

export interface ParentMe {
    about: ParentAbout;
    /** Farzandni rasm orqali qo‘shish yoqilganmi. */
    faceLink: boolean;
    /** Ota-ona hali ko‘rmagan javoblar soni (takliflar va murojaatlar). */
    feedbackUnseen: number;
    /** Ota-ona o‘z ro‘yxatidan chiqargan farzandlar (qaytarish mumkin). */
    language: string;
    today: string;
    preferences: { arrival: boolean; leave: boolean; absent: boolean; excuse: boolean; news: boolean };
    children: ParentChild[];
    billing: {
        enabled: boolean;
        active: boolean;
        until: string | null;
        used: number;
        limit: number;
        monthPrice: number;
        yearPrice: number;
        click: boolean;
    };
}

export type DayStatus = 'inside' | 'left' | 'anomaly' | 'excused' | 'absent' | 'day_off' | 'unconfigured' | 'conflict' | 'no_data' | 'no_record';

export interface ParentDay {
    date: string;
    status: DayStatus;
    firstInTime: string | null;
    lastOutTime: string | null;
    hasInPhoto: boolean;
    hasOutPhoto: boolean;
    excuse: { reason: string } | null;
    /** Dars (smena) boshlanishi, «HH:MM». */
    expectedStart?: string | null;
    /** Maktab chegarasidan oshgan kechikish (daqiqa); kechikmagan bo‘lsa null. */
    lateMinutes?: number | null;
}

export interface ParentMonth {
    month: string;
    child: ParentChild;
    stats: Record<DayStatus, number>;
    days: ParentDay[];
    late?: { days: number; totalMinutes: number };
}

export interface ParentTodayItem {
    personId: number;
    status: DayStatus;
    firstInTime: string | null;
    lastOutTime: string | null;
    hasInPhoto: boolean;
    lateMinutes: number | null;
}

export interface ParentToday {
    today: string;
    items: ParentTodayItem[];
}
