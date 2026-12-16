import { type ApiErrorBody, ErrorCode } from '@karbon/types';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Modo "solo HTTPS" (ADR 0016): con la CA instalada en los celulares, el puerto HTTP deja de
 * atender a la red local. Solo lo siguen usando este mismo equipo (la caja se conecta a
 * 127.0.0.1) y las rutas que un celular necesita antes de confiar en la CA.
 */

/** Rutas que siguen por HTTP: descargar la CA (aún no hay confianza) y la salud del servidor. */
export const HTTP_ALLOWED_PATHS: ReadonlySet<string> = new Set([
  '/api/v1/system/ca.crt',
  '/api/v1/health',
]);

export const HTTPS_REQUIRED_MESSAGE =
  'Este servidor solo acepta conexiones seguras. Instala el certificado del local en este equipo y entra por la dirección https:// que aparece en Configuración → Celulares.';

/** Estado que consulta el servidor en cada solicitud (en memoria: sin E/S por solicitud). */
export interface HttpsOnlyPolicy {
  readonly httpsOnly: boolean;
  readonly httpsPort: number;
}

const IPV4_MAPPED_PREFIX = '::ffff:';

function unmapIPv4(address: string): string {
  return address.startsWith(IPV4_MAPPED_PREFIX)
    ? address.slice(IPV4_MAPPED_PREFIX.length)
    : address;
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const plain = unmapIPv4(address);
  return plain === '::1' || plain.startsWith('127.');
}

/** El servidor HTTPS reenvía sus solicitudes al de Nest: el socket TLS las distingue. */
export function isEncrypted(request: IncomingMessage): boolean {
  return (request.socket as { encrypted?: boolean }).encrypted === true;
}

/** Una solicitud HTTP en claro desde otro equipo de la red, con el modo activo. */
export function isBlockedByHttpsOnly(policy: HttpsOnlyPolicy, request: IncomingMessage): boolean {
  return (
    policy.httpsOnly && !isEncrypted(request) && !isLoopbackAddress(request.socket.remoteAddress)
  );
}

/**
 * Dirección HTTPS equivalente, con la IP local por la que llegó la solicitud: no se usa la
 * cabecera Host, que la controla el cliente.
 */
export function httpsUrlFor(
  localAddress: string | undefined,
  httpsPort: number,
  originalUrl: string,
): string | null {
  if (!localAddress) return null;
  const plain = unmapIPv4(localAddress);
  const host = plain.includes(':') ? `[${plain}]` : plain;
  const port = httpsPort === 443 ? '' : `:${String(httpsPort)}`;
  return `https://${host}${port}${originalUrl}`;
}

function pathOf(url: string): string {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

/**
 * Middleware de Express: las páginas (PWA, KDS) se redirigen a HTTPS para que un acceso
 * guardado con http:// siga funcionando; la API responde 403 con `HTTPS_REQUIRED`.
 */
export function httpsOnlyMiddleware(policy: HttpsOnlyPolicy) {
  return (
    request: IncomingMessage & { originalUrl?: string },
    response: ServerResponse,
    next: () => void,
  ): void => {
    const url = request.originalUrl ?? request.url ?? '/';
    const path = pathOf(url);
    if (!isBlockedByHttpsOnly(policy, request) || HTTP_ALLOWED_PATHS.has(path)) {
      next();
      return;
    }
    const isPage =
      (request.method === 'GET' || request.method === 'HEAD') && !path.startsWith('/api/');
    const location = isPage
      ? httpsUrlFor(request.socket.localAddress, policy.httpsPort, url)
      : null;
    if (location) {
      // 302 y no 301: el navegador no la guarda, así que desactivar el modo deshace el cambio.
      response.statusCode = 302;
      response.setHeader('Location', location);
      response.end();
      return;
    }
    const requestId = request.headers['x-request-id'];
    const body: ApiErrorBody = {
      statusCode: 403,
      error: 'Forbidden',
      message: HTTPS_REQUIRED_MESSAGE,
      code: ErrorCode.HTTPS_REQUIRED,
      path: url,
      timestamp: new Date().toISOString(),
      ...(typeof requestId === 'string' ? { requestId } : {}),
    };
    response.statusCode = 403;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  };
}
