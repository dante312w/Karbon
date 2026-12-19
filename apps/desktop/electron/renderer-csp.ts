/**
 * CSP del renderer empaquetado (KRB-11, ADR 0024): solo scripts propios y conexiones al servidor
 * de Karbon que usa esta ventana (API, imágenes y tiempo real). Los estilos en línea se permiten
 * (avisos y documentos de impresión).
 */
export function rendererCsp(serverUrl: string): string {
  const api = new URL(serverUrl).origin;
  const realtime = api.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${api}`,
    "font-src 'self' data:",
    `connect-src 'self' ${api} ${realtime}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
