import {
  authorizedPost,
  authorizedPatch,
  authorizedDelete,
} from "@/lib/auth-session";

import type {
  CreateTerminalInput,
  Terminal,
  TerminalCheckResponse,
} from "@/types/terminal";

export function createTerminal(input: CreateTerminalInput): Promise<Terminal> {
  return authorizedPost<Terminal>("/terminals", input);
}

export interface PushTokenResponse {
  terminalId: number;
  pushEnabled: boolean;
  token: string;
  path: string;
  url: string | null;
  /** FaceAI yuz kameralari uchun manzil (shu token). */
  faceAiPath?: string;
  faceAiUrl?: string | null;
}

/** Yangi push token (eskisi bekor bo‘ladi). Token faqat shu javobda ko‘rinadi. */
export function generatePushToken(terminalId: number): Promise<PushTokenResponse> {
  return authorizedPost<PushTokenResponse>(`/terminals/${terminalId}/push/token`, {});
}

export function disablePushToken(terminalId: number): Promise<{ pushEnabled: boolean }> {
  return authorizedPost<{ pushEnabled: boolean }>(`/terminals/${terminalId}/push/disable`, {});
}

/** Kameraning bitta diagnostika so‘rovi natijasi (shaxsiy ma’lumotlar serverda yashiriladi). */
export interface FaceAiProbeResult {
  replied: boolean;
  status: number | null;
  /** Ko‘pchilik so‘rovlarda 1 — muvaffaqiyat; ro‘yxat so‘rovlarida — kameradagi jami son. */
  result: number | null;
  /** Javobdagi `success` (bo‘lmasa — null): `false` — kamera so‘rovni rad etgan. */
  success: boolean | null;
  /** Javobdagi `data` massivi uzunligi (massiv bo‘lmasa — null). */
  rows: number | null;
  /** Kamera JSON/rasm o‘rniga video oqimini (WebSocket kadrlari) yubordi. */
  stream: boolean;
  ms: number;
  bytes: number;
  error: string | null;
  preview: string;
}

export interface FaceAiDiagnostics {
  host: string;
  port: number;
  startedAt: string;
  durationMs: number;
  ports: Array<{ port: number; configured: boolean; probe: FaceAiProbeResult }>;
  apiPort: number | null;
  /** Kadr (JPEG) kelgan birinchi port (sozlangani ustuvor): Real vaqt rejimi kadrni shundan oladi. */
  snapshotPort: number | null;
  items: FaceAiDiagnosticItem[];
}

export interface FaceAiDiagnosticItem {
  key: string;
  method: "GET" | "POST";
  path: string;
  body: string;
  /** So‘rov yuborilgan port (kadr so‘rovi — ulanish mumkin bo‘lgan har bir port). */
  port: number;
  probe: FaceAiProbeResult;
}

/** FaceAI kamerasiga faqat-o‘qish so‘rovlarini yuborib, qaysi port/so‘rovga javob berishini tekshiradi. */
export function diagnoseFaceAi(terminalId: number): Promise<FaceAiDiagnostics> {
  return authorizedPost<FaceAiDiagnostics>(
    `/terminals/${terminalId}/faceai/diagnose`,
    {},
    90_000,
  );
}

/** FaceAI kamerasidagi bitta yozuv namunasi. */
export interface FaceAiCleanupSample {
  faceId: string;
  pnfl: string | null;
  name: string | null;
}

/** Kamera ro‘yxatining maktab ro‘yxati bilan solishtirilgan natijasi. */
export interface FaceAiCameraScan {
  terminalId: number;
  scannedAt: string;
  cameraTotal: number;
  listed: number;
  complete: boolean;
  schoolPersons: number;
  matched: number;
  stale: number;
  unknown: number;
  staleSample: FaceAiCleanupSample[];
  unknownSample: FaceAiCleanupSample[];
}

export type FaceAiDeleteScope = "STALE" | "UNKNOWN" | "ALL" | "ONE";

export interface FaceAiDeleteResult {
  terminalId: number;
  scope: FaceAiDeleteScope;
  requested: number;
  deleted: number;
  failed: number;
  failures: Array<{ faceId: string; message: string }>;
  before: number | null;
  after: number | null;
  removed: number | null;
}

/** Kamerani faqat o‘qiydi: nechta shaxs bor va ulardan nechtasi maktab ro‘yxatida yo‘q. */
export function scanFaceAiPersons(terminalId: number): Promise<FaceAiCameraScan> {
  return authorizedPost<FaceAiCameraScan>(
    `/terminals/${terminalId}/faceai/persons/scan`,
    {},
    90_000,
  );
}

export type FaceAiDeleteInput =
  | { scope: "STALE" | "UNKNOWN" | "ALL"; expectedCount: number }
  | { scope: "ONE"; pnfl: string };

/** Kameradan shaxslarni o‘chiradi. `expectedCount` — foydalanuvchi ko‘rgan son (eskirgan bo‘lsa server rad etadi). */
export function deleteFaceAiPersons(
  terminalId: number,
  input: FaceAiDeleteInput,
): Promise<FaceAiDeleteResult> {
  return authorizedPost<FaceAiDeleteResult>(
    `/terminals/${terminalId}/faceai/persons/delete`,
    { ...input, confirm: "DELETE_FACEAI_PERSONS" },
    120_000,
  );
}

export type FaceAiBackfillStatus = "verified" | "mismatch" | "unverified";

export interface FaceAiBackfillCalibration {
  status: FaceAiBackfillStatus;
  /** Bazadagi (push orqali kelgan) voqeaga aynan mos tushgan yozuvlar. */
  exactMatches: number;
  /** Bazadagi voqealarga eng ko‘p mos keladigan siljish (soniya) va unga to‘g‘ri keladigan UTC farqi (daqiqa). */
  shiftSeconds: number | null;
  suggestedOffsetMinutes: number | null;
  shiftMatches: number;
}

export interface FaceAiBackfillDay {
  date: string;
  status: "complete" | "partial" | "pending";
  records: number;
  alreadyHave: number;
  missing: number;
}

export interface FaceAiBackfillEdge {
  camera: string;
  interpreted: string;
}

export interface FaceAiBackfillReport {
  terminalId: number;
  generatedAt: string;
  from: string;
  to: string;
  utcOffsetMinutes: number;
  fetched: number;
  usable: number;
  alreadyHave: number;
  missing: number;
  skipped: {
    notRecognized: number;
    notPnfl: number;
    badTime: number;
    future: number;
    outOfRange: number;
    duplicates: number;
  };
  skippedTypes: number[];
  days: FaceAiBackfillDay[];
  complete: boolean;
  nextFrom: string | null;
  oldest: FaceAiBackfillEdge | null;
  newest: FaceAiBackfillEdge | null;
  calibration: FaceAiBackfillCalibration;
  applied: {
    inserted: number;
    failed: number;
    rebuiltDays: string[];
    rebuildErrors: Array<{ date: string; message: string }>;
  } | null;
}

export interface FaceAiBackfillInput {
  /** Toshkent sanasi, `YYYY-MM-DD`. */
  from: string;
  to: string;
  /** Kamera mahalliy vaqtining UTC dan farqi (daqiqa, 15 ga karrali). */
  utcOffsetMinutes: number;
}

/** Kamera yozuvlarini faqat o‘qiydi: bazada yo‘qlarini va vaqt zonasi to‘g‘riligini ko‘rsatadi. */
export function previewFaceAiBackfill(
  terminalId: number,
  input: FaceAiBackfillInput,
): Promise<FaceAiBackfillReport> {
  return authorizedPost<FaceAiBackfillReport>(
    `/terminals/${terminalId}/faceai/backfill/preview`,
    input,
    120_000,
  );
}

/** Bazada yo‘q yozuvlarni voqea sifatida qo‘shadi. `acceptUnverified` — vaqt zonasi tekshirilmagan bo‘lsa ham yozishga rozilik. */
export function applyFaceAiBackfill(
  terminalId: number,
  input: FaceAiBackfillInput & { acceptUnverified?: boolean },
): Promise<FaceAiBackfillReport> {
  return authorizedPost<FaceAiBackfillReport>(
    `/terminals/${terminalId}/faceai/backfill/apply`,
    { ...input, confirm: "BACKFILL_FACEAI_EVENTS" },
    180_000,
  );
}

/** FaceAI kamerasi soati va server soati farqi (faqat o‘qiydi). */
export interface FaceAiClockReading {
  terminalId: number;
  terminalName: string;
  /** Kamera soati (ISO, UTC). */
  cameraTime: string;
  serverTime: string;
  roundTripMs: number;
  /** Kamera − server, soniyada: musbat — kamera oldinda. */
  driftSeconds: number;
  status: "SYNCED" | "WARNING" | "CRITICAL";
  /** Farq butun soatga o‘xshasa (daqiqada, ishorasi bilan): vaqt zonasi/format farqi alomati. */
  offsetLikeMinutes: number | null;
  /** Kamera 5 daqiqadan ko‘p oldinda: voqealari «kelajak vaqti» sifatida rad etiladi. */
  eventsRejected: boolean;
}

export interface FaceAiClockSyncResult {
  terminalId: number;
  outcome: "in_sync" | "synced" | "unverified";
  before: FaceAiClockReading;
  after: FaceAiClockReading | null;
  message: string;
}

/**
 * Kamera soatini server vaqtiga sozlaydi. Farq 10 daqiqadan katta bo‘lsa, `acceptLargeDrift` bo‘lmasa
 * server `LARGE_DRIFT` (409) qaytaradi.
 */
export function syncFaceAiClock(
  terminalId: number,
  acceptLargeDrift = false,
): Promise<FaceAiClockSyncResult> {
  return authorizedPost<FaceAiClockSyncResult>(
    `/terminals/${terminalId}/faceai/time/sync`,
    { acceptLargeDrift },
    60_000,
  );
}

/** Bitta rol (begona, oq ro‘yxat, qora ro‘yxat, VIP) uchun signal sozlamasi. */
export interface FaceAiRoleAlarm {
  /** 1 — o‘tishda rele ishlaydi (eshik/turniket). */
  sensorOut: number;
  /** 1 — ovozli xabar. */
  voiceOut: number;
  voiceIndex: number;
}

/** Kameraning yuzni tanish sozlamalari: 1 — yoqilgan, 2 — o‘chirilgan (kamera qaytargandek). */
export interface FaceAiRecognitionSetup {
  livedetect: number | null;
  showface: number | null;
  checktemp: number | null;
  checkmask: number | null;
  checkhat: number | null;
  frthreshold: number | null;
  faceMaxTemp: number | null;
  /** Tartib: begona, oq ro‘yxat, qora ro‘yxat, VIP. */
  alarmOut: FaceAiRoleAlarm[];
}

export interface FaceAiSettingsView {
  terminalId: number;
  setup: FaceAiRecognitionSetup;
  recommended: {
    uploadType: 0 | 2;
    recognitionIntervalSeconds: number;
    heartbeatSeconds: number;
  };
}

export interface FaceAiSettingsInput {
  /** 0 — kamera olgan yuz rasmi, 2 — bazadagi namuna rasm. */
  uploadType?: 0 | 2;
  recognitionIntervalSeconds?: number;
  voice?: "on" | "off";
  /** Kalitli push manzili (kalit yaratilganda bir marta ko‘rsatiladi). */
  pushTokenUrl?: string;
  heartbeatSeconds?: number;
}

export interface FaceAiSettingStep {
  key: "uploadType" | "interval" | "voice" | "pushUrl" | "heartbeat";
  ok: boolean;
  message: string;
}

export interface FaceAiSettingsResult {
  terminalId: number;
  steps: FaceAiSettingStep[];
  setup: FaceAiRecognitionSetup | null;
}

/** Tanlangan sozlamalarni kameraga yozadi (har biri alohida natija bilan). Rele (eshik) o‘zgartirilmaydi. */
export function applyFaceAiSettings(
  terminalId: number,
  input: FaceAiSettingsInput,
): Promise<FaceAiSettingsResult> {
  return authorizedPost<FaceAiSettingsResult>(
    `/terminals/${terminalId}/faceai/settings/apply`,
    input,
    90_000,
  );
}

export function checkTerminal(
  terminalId: number,
): Promise<TerminalCheckResponse> {
  return authorizedPost<TerminalCheckResponse>(
    `/terminals/${terminalId}/check`,
    {},
  );
}
export function updateTerminal(
  terminalId: number,
  input: Partial<CreateTerminalInput>,
): Promise<Terminal> {
  return authorizedPatch<Terminal>(`/terminals/${terminalId}`, input);
}

interface TerminalArchiveResponse {
  success: boolean;
  message: string;
  terminalId: number;
  archivedAt: string | null;
}

export function archiveTerminal(
  terminalId: number,
): Promise<TerminalArchiveResponse> {
  return authorizedDelete<TerminalArchiveResponse>(`/terminals/${terminalId}`);
}

export function restoreTerminal(
  terminalId: number,
): Promise<TerminalArchiveResponse> {
  return authorizedPost<TerminalArchiveResponse>(
    `/terminals/${terminalId}/restore`,
    {},
  );
}
