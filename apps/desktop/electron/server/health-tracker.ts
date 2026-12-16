/** Cada cuánto se consulta `/api/v1/health` mientras el servidor está en línea. */
export const HEALTH_INTERVAL_MS = 15_000;
/** Fallos seguidos para avisar en la bandeja (30 s). */
const DEGRADED_AFTER = 2;
/** Fallos seguidos para intentar recuperarlo (1 min), y de nuevo cada minuto que siga caído. */
const RECOVER_EVERY = 4;

export type HealthCheck = 'ok' | 'database-down' | 'no-response';
export type HealthAction = 'none' | 'degraded' | 'recover' | 'recovered';

/**
 * Un proceso vivo no es un servidor sano: el backend puede quedar colgado o perder la base de
 * datos sin terminar. Este contador decide cuándo avisar y cuándo intervenir.
 */
export class HealthTracker {
  private failures = 0;

  record(check: HealthCheck): HealthAction {
    if (check === 'ok') {
      const wasDegraded = this.failures >= DEGRADED_AFTER;
      this.failures = 0;
      return wasDegraded ? 'recovered' : 'none';
    }
    this.failures += 1;
    if (this.failures % RECOVER_EVERY === 0) return 'recover';
    if (this.failures === DEGRADED_AFTER) return 'degraded';
    return 'none';
  }
}
