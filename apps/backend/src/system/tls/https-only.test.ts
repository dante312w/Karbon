import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  HTTPS_REQUIRED_MESSAGE,
  type HttpsOnlyPolicy,
  httpsOnlyMiddleware,
  httpsUrlFor,
  isBlockedByHttpsOnly,
  isLoopbackAddress,
} from './https-only.js';

const ACTIVE: HttpsOnlyPolicy = { httpsOnly: true, httpsPort: 3443 };
const INACTIVE: HttpsOnlyPolicy = { httpsOnly: false, httpsPort: 3443 };
const PHONE = '::ffff:192.168.1.40';
const SERVER = '::ffff:192.168.1.10';

function fakeRequest({
  method = 'GET',
  url = '/',
  remoteAddress = PHONE,
  encrypted = false,
}: {
  method?: string;
  url?: string;
  remoteAddress?: string;
  encrypted?: boolean;
} = {}): IncomingMessage & { originalUrl: string } {
  return {
    method,
    url,
    originalUrl: url,
    headers: { 'x-request-id': 'solicitud-de-prueba' },
    socket: { remoteAddress, localAddress: SERVER, ...(encrypted ? { encrypted: true } : {}) },
  } as unknown as IncomingMessage & { originalUrl: string };
}

function fakeResponse() {
  const headers: Record<string, string> = {};
  const response = {
    statusCode: 200,
    body: '',
    headers,
    setHeader: (name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    },
    end: (chunk?: string) => {
      response.body = chunk ?? '';
    },
  };
  return response;
}

function run(policy: HttpsOnlyPolicy, request: IncomingMessage & { originalUrl: string }) {
  const response = fakeResponse();
  const next = vi.fn();
  httpsOnlyMiddleware(policy)(request, response as unknown as ServerResponse, next);
  return { response, next };
}

describe('isLoopbackAddress', () => {
  it('reconoce este mismo equipo en IPv4, IPv6 e IPv4 mapeada', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
  });

  it('no confunde un equipo de la red con este', () => {
    expect(isLoopbackAddress(PHONE)).toBe(false);
    expect(isLoopbackAddress('192.168.1.127')).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });
});

describe('isBlockedByHttpsOnly', () => {
  it('solo bloquea HTTP en claro desde otro equipo con el modo activo', () => {
    expect(isBlockedByHttpsOnly(ACTIVE, fakeRequest())).toBe(true);
    expect(isBlockedByHttpsOnly(INACTIVE, fakeRequest())).toBe(false);
    expect(isBlockedByHttpsOnly(ACTIVE, fakeRequest({ encrypted: true }))).toBe(false);
    expect(isBlockedByHttpsOnly(ACTIVE, fakeRequest({ remoteAddress: '127.0.0.1' }))).toBe(false);
  });
});

describe('httpsUrlFor', () => {
  it('usa la IP local por la que llegó la solicitud, sin el prefijo IPv4 mapeado', () => {
    expect(httpsUrlFor(SERVER, 3443, '/app/#/kds')).toBe('https://192.168.1.10:3443/app/#/kds');
  });

  it('omite el puerto 443 y encierra IPv6 entre corchetes', () => {
    expect(httpsUrlFor('192.168.1.10', 443, '/')).toBe('https://192.168.1.10/');
    expect(httpsUrlFor('fe80::1', 3443, '/')).toBe('https://[fe80::1]:3443/');
  });

  it('sin IP local no hay a dónde redirigir', () => {
    expect(httpsUrlFor(undefined, 3443, '/')).toBeNull();
  });
});

describe('httpsOnlyMiddleware', () => {
  it('deja pasar todo con el modo inactivo', () => {
    const { next } = run(INACTIVE, fakeRequest({ url: '/api/v1/orders' }));
    expect(next).toHaveBeenCalledOnce();
  });

  it('deja pasar a este equipo (la caja) y a HTTPS con el modo activo', () => {
    expect(run(ACTIVE, fakeRequest({ remoteAddress: '::1' })).next).toHaveBeenCalledOnce();
    expect(run(ACTIVE, fakeRequest({ encrypted: true })).next).toHaveBeenCalledOnce();
  });

  it('sigue sirviendo por HTTP la CA y la salud, aun con parámetros', () => {
    expect(run(ACTIVE, fakeRequest({ url: '/api/v1/system/ca.crt' })).next).toHaveBeenCalledOnce();
    expect(run(ACTIVE, fakeRequest({ url: '/api/v1/health?t=1' })).next).toHaveBeenCalledOnce();
  });

  it('redirige las páginas a HTTPS con 302', () => {
    const { response, next } = run(ACTIVE, fakeRequest({ url: '/app/?v=2' }));
    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('https://192.168.1.10:3443/app/?v=2');
  });

  it('rechaza la API por HTTP con 403 y el código HTTPS_REQUIRED', () => {
    const { response, next } = run(ACTIVE, fakeRequest({ method: 'POST', url: '/api/v1/orders' }));
    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toMatchObject({
      statusCode: 403,
      code: 'HTTPS_REQUIRED',
      message: HTTPS_REQUIRED_MESSAGE,
      path: '/api/v1/orders',
      requestId: 'solicitud-de-prueba',
    });
  });

  it('no redirige un envío de formulario a una página: también lo rechaza', () => {
    const { response } = run(ACTIVE, fakeRequest({ method: 'POST', url: '/' }));
    expect(response.statusCode).toBe(403);
  });
});
