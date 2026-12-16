import type { AuthUser } from '@karbon/types';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrowserSessionStore, type StoredSession } from './session-store';

const USER = { id: 'u1', name: 'Laura', username: 'laura', permissions: [] } as unknown as AuthUser;
const SESSION: StoredSession = {
  accessToken: 'acceso',
  refreshToken: 'renovacion-0123456789-abcdef',
  expiresAt: Date.now() + 60_000,
  user: USER,
};

describe('createBrowserSessionStore', () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('modo cookie: no guarda ningún token en el almacenamiento', () => {
    const store = createBrowserSessionStore('k', 'cookie');
    store.set({ ...SESSION, refreshToken: null });
    expect(window.localStorage.getItem('k')).toBe(JSON.stringify({ user: USER }));
    const stored = [window.localStorage.getItem('k'), window.sessionStorage.getItem('k')];
    expect(stored.join(' ')).not.toContain('acceso');
  });

  it('modo cookie: al abrir recupera al usuario con una sesión por renovar', () => {
    window.localStorage.setItem('k', JSON.stringify({ user: USER }));
    const session = createBrowserSessionStore('k', 'cookie').get();
    expect(session).toMatchObject({ accessToken: '', refreshToken: null, expiresAt: 0 });
    expect(session?.user.id).toBe('u1');
  });

  it('modo cookie: migra la sesión antigua, conserva el token solo en memoria', () => {
    window.localStorage.setItem('k', JSON.stringify(SESSION));
    const session = createBrowserSessionStore('k', 'cookie').get();
    expect(session?.refreshToken).toBe(SESSION.refreshToken);
    expect(window.localStorage.getItem('k')).toBe(JSON.stringify({ user: USER }));
  });

  it('modo token: la sesión va en sessionStorage y sale de localStorage', () => {
    window.localStorage.setItem('k', JSON.stringify(SESSION));
    const store = createBrowserSessionStore('k', 'token');
    expect(store.get()).toEqual(SESSION);
    expect(window.localStorage.getItem('k')).toBeNull();
    expect(window.sessionStorage.getItem('k')).toBe(JSON.stringify(SESSION));
    store.set(null);
    expect(window.sessionStorage.getItem('k')).toBeNull();
  });
});
