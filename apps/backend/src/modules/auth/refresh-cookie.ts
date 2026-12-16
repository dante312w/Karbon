import type { Request, Response } from 'express';

/**
 * Las apps servidas por el propio backend (PWA de meseros, KDS y caja web en `/app/`) piden
 * con esta cabecera que el refresh token viaje en una cookie `HttpOnly`: así ningún script de
 * la página puede leerlo (KRB-11, ADR 0024). Es una cabecera propia a propósito: otro sitio no
 * puede enviarla sin una verificación CORS previa, que el servidor no autoriza, y la cookie es
 * `SameSite=Strict`. El escritorio (Electron, otro origen) sigue recibiendo el token en el cuerpo.
 */
export const SESSION_MODE_HEADER = 'x-karbon-session';
export const REFRESH_COOKIE = 'karbon_rt';
const COOKIE_PATH = '/api/v1/auth';

export function wantsRefreshCookie(request: Request): boolean {
  return request.headers[SESSION_MODE_HEADER] === 'cookie';
}

export function readRefreshCookie(request: Request): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== REFRESH_COOKIE) continue;
    const value = part.slice(separator + 1).trim();
    return value === '' ? null : decodeURIComponent(value);
  }
  return null;
}

export function setRefreshCookie(
  request: Request,
  response: Response,
  token: string,
  maxAgeMs: number,
): void {
  response.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    // En HTTP (red local sin certificado) el navegador descartaría una cookie `Secure`.
    secure: request.secure,
    path: COOKIE_PATH,
    maxAge: maxAgeMs,
  });
}

export function clearRefreshCookie(request: Request, response: Response): void {
  response.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: 'strict',
    secure: request.secure,
    path: COOKIE_PATH,
  });
}
