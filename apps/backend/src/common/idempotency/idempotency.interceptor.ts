import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@karbon/types';
import { catchError, from, map, Observable, of, switchMap, throwError } from 'rxjs';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedRequest } from '../auth/authenticated-user.js';
import { badRequest, conflict } from '../errors/domain-error.js';
import { idempotencyContext } from './idempotency-context.js';

const HEADER = 'idempotency-key';
const KEY_PATTERN = /^[\w-]{8,100}$/;
/** Las transacciones más largas duran 20 s: pasado este margen nadie está ejecutando la clave. */
const ABANDONED_AFTER_MS = 2 * 60 * 1000;

/**
 * Hace idempotente una operación cuando el cliente envía `Idempotency-Key`: el primer intento
 * se ejecuta y su respuesta se guarda; los reintentos con la misma clave reciben esa respuesta.
 * Imprescindible para las colas offline de los celulares y los reintentos por red inestable.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const key = request.headers[HEADER];
    const userId = request.user?.id;
    if (typeof key !== 'string' || !userId) return next.handle();
    if (!KEY_PATTERN.test(key)) throw badRequest('Idempotency-Key inválida');
    // Nest aplica el código HTTP después de los interceptores: se toma de la metadata.
    const statusCode =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
      (request.method === 'POST' ? HttpStatus.CREATED : HttpStatus.OK);
    const route = `${request.method} ${(request.route as { path?: string } | undefined)?.path ?? request.path}`;
    const where = { userId_key: { userId, key } };

    return from(this.claim(userId, key, route)).pipe(
      switchMap((stored) => {
        if (stored !== null) return of(stored);
        // El controlador corre dentro del contexto de la clave: su transacción la marca como
        // confirmada (`markIdempotentWrite`).
        const handled = new Observable<unknown>((subscriber) =>
          idempotencyContext.run({ userId, key }, () => next.handle().subscribe(subscriber)),
        );
        return handled.pipe(
          // Un fallo libera la clave para reintentar, salvo que la operación ya se haya
          // confirmado (el error vino después, p. ej. al imprimir): repetirla la duplicaría.
          catchError((error: unknown) =>
            from(
              this.prisma.idempotencyKey.deleteMany({ where: { userId, key, committedAt: null } }),
            ).pipe(switchMap(() => throwError(() => error))),
          ),
          // La operación ya se confirmó: si guardar la respuesta falla, la clave NO se libera
          // (liberarla dejaría que un reintento la ejecutara dos veces). Queda "en curso" y se
          // recupera con la regla de claves abandonadas de `claim`.
          switchMap((body: unknown) =>
            from(
              this.prisma.idempotencyKey
                .update({ where, data: { statusCode, response: body ?? Prisma.JsonNull } })
                .catch((error: unknown) => {
                  this.logger.error(
                    `No se guardó la respuesta idempotente de ${route}: ${String(error)}`,
                  );
                }),
            ).pipe(map(() => body)),
          ),
        );
      }),
    );
  }

  /** Reserva la clave; si ya existe devuelve la respuesta guardada. */
  private async claim(userId: string, key: string, route: string): Promise<unknown> {
    try {
      await this.prisma.idempotencyKey.create({ data: { userId, key, route } });
      return null;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
        throw error;
    }
    const existing = await this.prisma.idempotencyKey.findUniqueOrThrow({
      where: { userId_key: { userId, key } },
    });
    if (existing.route !== route) {
      throw conflict(
        ErrorCode.IDEMPOTENCY_KEY_REUSED,
        'La clave de idempotencia ya se usó en otra operación',
      );
    }
    if (existing.statusCode === null && existing.committedAt !== null) {
      // Se aplicó, pero la respuesta no alcanzó a guardarse (reinicio justo después): nunca se
      // vuelve a ejecutar. El cliente actualiza y ve el resultado.
      throw conflict(
        ErrorCode.IDEMPOTENCY_ALREADY_APPLIED,
        'La operación ya se registró; actualiza para ver el resultado',
      );
    }
    if (existing.statusCode === null) {
      // Una clave "en curso" sin confirmar y más vieja que cualquier transacción posible quedó
      // abandonada (el servidor se reinició a mitad, antes de confirmar): se reclama de forma
      // atómica y se ejecuta de nuevo.
      const reclaimed = await this.prisma.idempotencyKey.updateMany({
        where: {
          userId,
          key,
          statusCode: null,
          committedAt: null,
          createdAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) },
        },
        data: { createdAt: new Date() },
      });
      if (reclaimed.count === 1) return null;
      throw conflict(
        ErrorCode.IDEMPOTENCY_IN_PROGRESS,
        'La operación original todavía está en curso',
      );
    }
    return existing.response;
  }
}

/** Marca un endpoint como idempotente con la cabecera `Idempotency-Key`. */
export const Idempotent = (): MethodDecorator & ClassDecorator =>
  UseInterceptors(IdempotencyInterceptor);
