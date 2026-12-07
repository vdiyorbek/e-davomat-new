import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, catchError, tap, throwError } from 'rxjs';

import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { AUDIT_KEY, type AuditMeta } from './audit.decorator';
import { AuditService } from './audit.service';

function entityIdOf(request: Request, result: unknown): string | null {
  const params = request.params as Record<string, string | undefined>;
  const fromParams =
    params.id ??
    params.membershipId ??
    params.userId ??
    params.classId ??
    params.key ??
    params.schoolId ??
    params.linkId ??
    null;
  if (fromParams) return fromParams;
  if (result && typeof result === 'object' && 'id' in result) {
    const id = result.id;
    if (typeof id === 'string' || typeof id === 'number') return String(id);
  }
  return null;
}

/** @Audit(...) bilan belgilangan metodlar bajarilganda jurnalga yozadi. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<AuditMeta | undefined>(
      AUDIT_KEY,
      context.getHandler(),
    );
    if (!meta) return next.handle();

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const write = (
      status: 'OK' | 'FAIL',
      httpStatus: number,
      result: unknown,
      error?: string,
    ) => {
      void this.audit.log({
        userId: request.authUser?.id ?? null,
        // Kirishdan oldin foydalanuvchi aniqlanmagan: urinilgan login (parol emas) yoziladi.
        userLogin:
          request.authUser?.login ??
          (typeof (request.body as { login?: unknown } | undefined)?.login ===
          'string'
            ? (request.body as { login: string }).login
            : null),
        userRole: request.authUser?.role ?? null,
        action: meta.action,
        entityType: meta.entityType ?? null,
        entityId: entityIdOf(request, result),
        status,
        httpStatus,
        ip: request.ip ?? null,
        details: {
          params: request.params,
          body: request.body as unknown,
          ...(error ? { xato: error } : {}),
        },
      });
    };

    return next.handle().pipe(
      tap((result) =>
        write(
          'OK',
          context.switchToHttp().getResponse<{ statusCode: number }>()
            .statusCode,
          result,
        ),
      ),
      catchError((error: unknown) => {
        const httpStatus =
          error instanceof HttpException ? error.getStatus() : 500;
        write(
          'FAIL',
          httpStatus,
          null,
          error instanceof Error ? error.message.slice(0, 200) : 'xato',
        );
        return throwError(() => error);
      }),
    );
  }
}
