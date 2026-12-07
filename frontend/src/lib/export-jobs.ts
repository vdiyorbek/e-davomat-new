import { authorizedDelete, authorizedGet, authorizedPost } from '@/lib/auth-session';

export type ExportJobStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELED';

export interface ExportJob {
    id: number;
    kind: 'ROWS' | 'SUMMARY' | 'PARENT_MESSAGES';
    membershipType: 'STUDENT' | 'TEACHER';
    status: ExportJobStatus;
    progressRows: number;
    totalRows: number | null;
    fileName: string | null;
    fileSize: number | null;
    error: string | null;
    createdAt: string;
    finishedAt: string | null;
    expiresAt: string | null;
    from: string | null;
    to: string | null;
    filters: Record<string, string | number | null>;
}

export interface CreateExportResponse {
    job: ExportJob;
    /** Kichik hajm: sahifada kutib turilib, o‘zi yuklab olinadi. */
    quick: boolean;
    reused: boolean;
    estimatedRows: number;
}

export const isActive = (job: ExportJob) => job.status === 'QUEUED' || job.status === 'RUNNING';

export function createExportJob(body: {
    kind: 'ROWS' | 'SUMMARY';
    membershipType: 'STUDENT' | 'TEACHER';
    query: Record<string, string | number>;
}) {
    return authorizedPost<CreateExportResponse>('/export-jobs', body);
}

export function listExportJobs(signal?: AbortSignal) {
    return authorizedGet<{ items: ExportJob[] }>('/export-jobs', signal);
}

/** Ota-onalarga xabarlar jurnalini Excelga yuklash (orqa fonda). */
export function createMessagesExport(filters: Record<string, string>) {
    return authorizedPost<{ job: ExportJob; reused: boolean; totalRows: number }>('/export-jobs/parent-messages', filters);
}

export function listMessagesExports(signal?: AbortSignal) {
    return authorizedGet<{ items: ExportJob[] }>('/export-jobs/parent-messages', signal);
}

export function deleteExportJob(id: number) {
    return authorizedDelete<{ status: string }>(`/export-jobs/${id}`);
}

/** Tayyor faylni brauzerga yuklab beradi. */
export async function downloadExportJob(job: Pick<ExportJob, 'id' | 'fileName'>): Promise<void> {
    const blob = await authorizedGet<Blob>(`/export-jobs/${job.id}/download`, undefined, 'blob', 600_000);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = job.fileName ?? `eksport-${job.id}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function formatBytes(bytes: number | null): string {
    if (bytes === null) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
