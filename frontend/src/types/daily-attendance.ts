export type AttendancePhotoStatus =
  | "PENDING"
  | "DOWNLOADED"
  | "MISSING"
  | "FAILED";

export type AttendanceStatus =
  | "inside"
  | "left"
  | "excused"
  | "absent"
  | "anomaly"
  | "day_off"
  | "unconfigured"
  | "conflict"
  | "no_data";

export type CalendarStatus =
  | "WORK_DAY"
  | "DAY_OFF"
  | "UNCONFIGURED"
  | "CONFLICT";

export interface DailyAttendance {
  id: string;
  date: string;
  pnfl: string;
  attendanceStatus: AttendanceStatus;
  /** Dars (smena) yoki birinchi dars boshlanishi, «HH:MM». */
  expectedStart: string | null;
  /** Kelish vaqti boshlanishdan necha daqiqa keyin (erta bo‘lsa 0). */
  lateMinutes: number | null;
  /** Maktab chegarasidan oshgan kechikish. */
  isLate: boolean | null;
  classId: number | null;
  className: string | null;
  academicYear: string | null;
  calendarStatus: CalendarStatus;
  excuseId: number | null;
  excuseReason: "ILLNESS" | "OLYMPIAD" | "FAMILY" | "OTHER" | null;
  membershipType: "STUDENT" | "TEACHER";

  person: {
    id: number;
    firstName: string;
    lastName: string;
    middleName: string | null;
  } | null;

  firstInTime: string | null;
  firstInEventId: string | null;
  /** Kalendar sozlanmagan, lekin maktabda kelganlar bor: o‘quv kuni deb faraz qilingan. */
  calendarAssumed?: boolean;
  firstInUrl: string | null;
  firstInPhotoStatus: AttendancePhotoStatus | null;

  lastOutTime: string | null;
  lastOutEventId: string | null;
  lastOutUrl: string | null;
  lastOutPhotoStatus: AttendancePhotoStatus | null;

  schoolId: number;
  districtId: number;
  regionId: number;

  school: { id: number; name: string };
  district: { id: number; name: string };
  region: { id: number; name: string };

  createdAt: string;
  updatedAt: string;
}

export interface DailyAttendancePageResponse {
  data: DailyAttendance[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AttendancePeriodRow {
  pnfl: string;
  person: { id: number; firstName: string; lastName: string; middleName: string | null } | null;
  schoolId: number;
  school: { id: number; name: string; districtName: string };
  className: string | null;
  workDays: number;
  presentDays: number;
  absentDays: number;
  excusedDays: number;
  lateDays: number;
  lateMinutes: number;
}

export interface AttendancePeriodResponse {
  data: AttendancePeriodRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  from: string;
  to: string;
  days: number;
}
