import { readFileSync, writeFileSync } from 'node:fs';

export const PREFERENCES_FILE = 'escritorio.json';

export interface DesktopPreferences {
  /** Windows reabre Karbon si se cierra o falla (tarea programada "vigilante"). */
  reopenIfClosed: boolean;
  /** El usuario eligió "Salir" en la bandeja: el vigilante no lo reabre hasta que lo abran. */
  stoppedByUser: boolean;
}

const DEFAULTS: DesktopPreferences = { reopenIfClosed: true, stoppedByUser: false };

/** Lectura síncrona: se necesita antes de `app.whenReady()` para decidir si arrancar. */
export function readPreferences(file: string): DesktopPreferences {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Record<string, unknown>>;
    return {
      reopenIfClosed:
        typeof raw.reopenIfClosed === 'boolean' ? raw.reopenIfClosed : DEFAULTS.reopenIfClosed,
      stoppedByUser:
        typeof raw.stoppedByUser === 'boolean' ? raw.stoppedByUser : DEFAULTS.stoppedByUser,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writePreferences(file: string, preferences: DesktopPreferences): void {
  writeFileSync(file, JSON.stringify(preferences, null, 2), { mode: 0o600 });
}

/**
 * Un arranque del vigilante solo sigue si la opción está activa y nadie apagó Karbon a
 * propósito. Abrirlo a mano o con Windows sí arranca siempre (y borra la marca de "Salir").
 */
export function shouldWatchdogLaunchContinue(preferences: DesktopPreferences): boolean {
  return preferences.reopenIfClosed && !preferences.stoppedByUser;
}
