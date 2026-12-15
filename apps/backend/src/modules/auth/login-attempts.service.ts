import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@karbon/types';
import { DomainError } from '../../common/errors/domain-error.js';

/** Fallos seguidos que bloquean la cuenta y por cuánto tiempo. */
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 5 * 60 * 1000;

interface AttemptState {
  failures: number;
  lockedUntil: number;
}

/**
 * Bloqueo por cuenta tras varios fallos seguidos de clave o PIN. Complementa el límite por IP:
 * un PIN de 4 dígitos (10.000 combinaciones) ya no se adivina repartiendo intentos entre varios
 * celulares de la red. Vive en memoria (servidor único): reiniciar el servidor lo limpia.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly states = new Map<string, AttemptState>();

  /** Lanza 429 si la cuenta está bloqueada. */
  assertAllowed(key: string): void {
    const state = this.states.get(key);
    if (!state || state.lockedUntil <= Date.now()) return;
    const seconds = Math.ceil((state.lockedUntil - Date.now()) / 1000);
    throw new DomainError(
      ErrorCode.RATE_LIMITED,
      `Demasiados intentos fallidos. Espera ${String(Math.ceil(seconds / 60))} min o pide ayuda al administrador.`,
      HttpStatus.TOO_MANY_REQUESTS,
      { retryAfterSeconds: seconds },
    );
  }

  /** Registra un fallo; devuelve true si con este fallo la cuenta quedó bloqueada. */
  fail(key: string): boolean {
    const state = this.states.get(key) ?? { failures: 0, lockedUntil: 0 };
    state.failures += 1;
    const locked = state.failures >= MAX_FAILED_ATTEMPTS;
    if (locked) {
      state.failures = 0;
      state.lockedUntil = Date.now() + LOCK_MS;
    }
    this.states.set(key, state);
    return locked;
  }

  succeed(key: string): void {
    this.states.delete(key);
  }

  /** Desbloqueo manual (p. ej. al cambiar el PIN desde administración). */
  reset(key: string): void {
    this.states.delete(key);
  }
}
