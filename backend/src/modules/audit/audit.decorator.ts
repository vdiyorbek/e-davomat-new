import { SetMetadata } from '@nestjs/common';

export const AUDIT_KEY = 'audit';

export interface AuditMeta {
  /** Masalan: user.update, parent.broadcast.create */
  action: string;
  entityType?: string;
}

/** Controller metodini audit jurnaliga yozib boradi (muvaffaqiyatli va xato holatlar). */
export const Audit = (action: string, entityType?: string) =>
  SetMetadata(AUDIT_KEY, { action, entityType } satisfies AuditMeta);
