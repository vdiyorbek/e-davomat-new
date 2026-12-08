import { useApiQuery } from '@/hooks/useApiQuery';
import { useInterval } from '@/hooks/useInterval';

import { SCHEDULED_BROADCASTS_PATH } from './broadcastRows';
import type { BroadcastRow } from './broadcastRows';

/** Hali yuborilmagan rejalashtirilgan e’lonlar; ro‘yxat bo‘sh bo‘lmasa har 30 soniyada yangilanadi (vaqti kelganlari ketib qoladi). */
export function useScheduledBroadcasts() {
    const query = useApiQuery<BroadcastRow[]>(SCHEDULED_BROADCASTS_PATH);
    useInterval(query.retry, (query.data?.length ?? 0) > 0 ? 30_000 : null);
    return query;
}
