import type { LoginResponse } from '@karbon/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, startApp } from './integration/harness.js';

const COOKIE_MODE = { 'X-Karbon-Session': 'cookie' };

function refreshCookie(response: request.Response): string {
  const raw = response.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((value) => value.startsWith('karbon_rt='));
  if (!cookie) throw new Error('La respuesta no trae la cookie karbon_rt');
  return cookie;
}

/** Refresh token en cookie HttpOnly para las apps web y CSP estricta (KRB-11, ADR 0024). */
describe('Sesión con cookie HttpOnly y CSP (integración)', () => {
  let harness: Harness;
  const api = () => request(harness.app.getHttpServer());
  const login = () =>
    api()
      .post('/api/v1/auth/login')
      .set(COOKIE_MODE)
      .send({ username: 'admin', password: 'Admin123*' })
      .expect(200);

  beforeAll(async () => {
    harness = await startApp();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('en modo cookie el refresh token nunca viaja en el cuerpo', async () => {
    const response = await login();
    const body = response.body as LoginResponse;
    expect(body.refreshToken).toBeNull();
    expect(body.accessToken).toBeTruthy();
    const cookie = refreshCookie(response);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth');
  });

  it('renueva con la cookie, la rota y la de antes deja de servir', async () => {
    const first = refreshCookie(await login()).split(';')[0] ?? '';
    const renewed = await api()
      .post('/api/v1/auth/refresh')
      .set(COOKIE_MODE)
      .set('Cookie', first)
      .send({})
      .expect(200);
    expect((renewed.body as LoginResponse).refreshToken).toBeNull();
    const second = refreshCookie(renewed).split(';')[0] ?? '';
    expect(second).not.toBe(first);

    // Reusar la cookie rotada se trata como robo: 401 y la cookie se borra.
    const reused = await api()
      .post('/api/v1/auth/refresh')
      .set(COOKIE_MODE)
      .set('Cookie', first)
      .send({})
      .expect(401);
    expect(refreshCookie(reused)).toContain('karbon_rt=;');
  });

  it('sin la cabecera propia la cookie no se acepta (protección CSRF)', async () => {
    const cookie = refreshCookie(await login()).split(';')[0] ?? '';
    await api().post('/api/v1/auth/refresh').set('Cookie', cookie).send({}).expect(401);
  });

  it('cerrar sesión borra la cookie y revoca la sesión', async () => {
    const cookie = refreshCookie(await login()).split(';')[0] ?? '';
    const out = await api()
      .post('/api/v1/auth/logout')
      .set(COOKIE_MODE)
      .set('Cookie', cookie)
      .send({})
      .expect(204);
    expect(refreshCookie(out)).toContain('karbon_rt=;');
    await api()
      .post('/api/v1/auth/refresh')
      .set(COOKIE_MODE)
      .set('Cookie', cookie)
      .send({})
      .expect(401);
  });

  it('el escritorio (sin cabecera) sigue recibiendo el token en el cuerpo', async () => {
    const response = await api()
      .post('/api/v1/auth/login')
      .send({ username: 'admin', password: 'Admin123*' })
      .expect(200);
    expect((response.body as LoginResponse).refreshToken).toEqual(expect.any(String));
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('responde con una CSP que solo permite scripts propios', async () => {
    const response = await api().get('/api/v1/health').expect(200);
    const csp = String(response.headers['content-security-policy']);
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
