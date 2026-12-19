import type { AuthUser, LoginResponse } from '@karbon/types';

/**
 * Dónde vive el refresh token (KRB-11, ADR 0024):
 * - `cookie`: apps servidas por el backend (PWA, KDS, caja web). Lo guarda el navegador en una
 *   cookie `HttpOnly`; ningún script lo ve.
 * - `token`: escritorio Electron (otro origen). Va en el cuerpo y se guarda en `sessionStorage`.
 * En ambos casos el access token vive solo en memoria y nada de esto queda en `localStorage`.
 */
export type SessionMode = 'cookie' | 'token';

export interface StoredSession {
  /** Vacío mientras se recupera la sesión al abrir la app (se renueva con la cookie). */
  accessToken: string;
  /** `null` en modo cookie. */
  refreshToken: string | null;
  /** Epoch ms en que vence el access token. */
  expiresAt: number;
  user: AuthUser;
}

export interface SessionStore {
  readonly mode: SessionMode;
  get: () => StoredSession | null;
  set: (session: StoredSession | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function toStoredSession(response: LoginResponse): StoredSession {
  return {
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    expiresAt: Date.now() + response.expiresIn * 1000,
    user: response.user,
  };
}

function isUser(value: unknown): value is AuthUser {
  return typeof value === 'object' && value !== null && 'id' in value && 'permissions' in value;
}

function isStoredSession(value: unknown): value is StoredSession {
  return (
    typeof value === 'object' &&
    value !== null &&
    'accessToken' in value &&
    'refreshToken' in value &&
    'user' in value &&
    isUser(value.user)
  );
}

function readJson(storage: Storage, key: string): unknown {
  const raw = storage.getItem(key);
  return raw ? (JSON.parse(raw) as unknown) : null;
}

/** Sesión que se recupera con la cookie: el primer pedido a la API la renueva. */
function pendingSession(user: AuthUser, refreshToken: string | null = null): StoredSession {
  return { accessToken: '', refreshToken, expiresAt: 0, user };
}

/**
 * Sesión del navegador. En modo cookie se guarda en `localStorage` solo el usuario (nombre y
 * permisos, para abrir la app sin red) y se sincroniza entre pestañas; los tokens quedan en
 * memoria. En modo token la sesión completa va en `sessionStorage`. Si el almacenamiento está
 * bloqueado, todo queda en memoria. Las sesiones guardadas por versiones anteriores (tokens en
 * `localStorage`) se migran al abrir y se borran de ahí.
 */
export function createBrowserSessionStore(key: string, mode: SessionMode): SessionStore {
  const listeners = new Set<() => void>();

  const readCookieMode = (): StoredSession | null => {
    const stored = readJson(window.localStorage, key);
    if (isStoredSession(stored)) {
      // Versión anterior: el refresh token se usa una vez (desde memoria) para obtener la
      // cookie y se borra del almacenamiento.
      window.localStorage.setItem(key, JSON.stringify({ user: stored.user }));
      return pendingSession(stored.user, stored.refreshToken);
    }
    if (typeof stored === 'object' && stored !== null && 'user' in stored && isUser(stored.user))
      return pendingSession(stored.user);
    return null;
  };

  const readTokenMode = (): StoredSession | null => {
    const legacy = readJson(window.localStorage, key);
    if (legacy !== null) {
      window.localStorage.removeItem(key);
      if (isStoredSession(legacy)) window.sessionStorage.setItem(key, JSON.stringify(legacy));
    }
    const stored = readJson(window.sessionStorage, key);
    return isStoredSession(stored) ? stored : null;
  };

  const read = (): StoredSession | null => {
    try {
      return mode === 'cookie' ? readCookieMode() : readTokenMode();
    } catch {
      return null;
    }
  };

  const write = (session: StoredSession | null): void => {
    try {
      const storage = mode === 'cookie' ? window.localStorage : window.sessionStorage;
      if (!session) storage.removeItem(key);
      else if (mode === 'cookie') storage.setItem(key, JSON.stringify({ user: session.user }));
      else storage.setItem(key, JSON.stringify(session));
    } catch {
      // Sin almacenamiento: la sesión dura lo que dure la pestaña.
    }
  };

  let current = read();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  if (mode === 'cookie') {
    // Otra pestaña ingresó o cerró la sesión: la cookie es compartida, así que basta con
    // seguir al usuario guardado (sin pisar el access token propio si es el mismo usuario).
    window.addEventListener('storage', (event) => {
      if (event.key !== key) return;
      const next = read();
      if (next === null) current = null;
      else if (current?.user.id !== next.user.id) current = next;
      else return;
      notify();
    });
  }

  return {
    mode,
    get: () => current,
    set: (session) => {
      current = session;
      write(session);
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Almacén en memoria (pruebas, ventanas efímeras). */
export function createMemorySessionStore(
  initial: StoredSession | null = null,
  mode: SessionMode = 'token',
): SessionStore {
  const listeners = new Set<() => void>();
  let current = initial;
  return {
    mode,
    get: () => current,
    set: (session) => {
      current = session;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
