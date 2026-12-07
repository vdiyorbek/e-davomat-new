export type CheckStatus = 'ok' | 'warn' | 'crit';

export type CheckKey = 'database' | 'redis' | 'queues' | 'disk' | 'push' | 'stats' | 'photos' | 'terminals' | 'telegram' | 'process' | 'server' | 'face';

export interface HealthCheck {
    key: CheckKey;
    status: CheckStatus;
    metrics: Record<string, number | string | null>;
    since: string;
    /** So‘nggi ≈ 60 ta tekshiruv holati (eskisi birinchi). */
    trend?: CheckStatus[];
}

export interface HealthSnapshot {
    generatedAt: string;
    overall: CheckStatus;
    checks: HealthCheck[];
}

export interface HealthIncident {
    key: CheckKey;
    from: CheckStatus;
    to: CheckStatus;
    at: string;
}
