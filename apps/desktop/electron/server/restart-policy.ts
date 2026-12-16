/** Reinicio rápido tras una caída aislada del backend. */
export const QUICK_RESTART_DELAY_MS = 2_000;
/** Pausa cuando el backend cae una y otra vez: se sigue intentando, pero sin saturar el equipo. */
export const COOL_DOWN_DELAY_MS = 60_000;
const MAX_QUICK_RESTARTS = 5;
const RESTART_WINDOW_MS = 60_000;

export interface RestartPlan {
  /** Momentos de los reinicios del último minuto, incluido este. */
  history: number[];
  delayMs: number;
  /** `true` si se superaron los reinicios rápidos y toca esperar. */
  coolingDown: boolean;
}

/**
 * Antes el backend se rendía tras 5 caídas en un minuto y la red local quedaba sin servicio
 * hasta reabrir la app. Ahora nunca se rinde: después de 5 reinicios rápidos espera un minuto
 * entre intentos (p. ej. mientras se libera un puerto o vuelve la base de datos).
 */
export function planRestart(history: readonly number[], now: number): RestartPlan {
  const recent = [...history.filter((time) => now - time < RESTART_WINDOW_MS), now];
  const coolingDown = recent.length > MAX_QUICK_RESTARTS;
  return {
    history: recent,
    coolingDown,
    delayMs: coolingDown ? COOL_DOWN_DELAY_MS : QUICK_RESTART_DELAY_MS,
  };
}
