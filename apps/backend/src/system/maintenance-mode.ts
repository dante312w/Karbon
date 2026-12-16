import { Injectable, Logger } from '@nestjs/common';
import { type ApiErrorBody, ErrorCode } from '@karbon/types';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { EventsService } from '../modules/realtime/events.service.js';

export const MAINTENANCE_MESSAGE =
  'Se está restaurando un respaldo. Espera unos segundos y vuelve a intentarlo.';
/** Sugerencia a los clientes para reintentar (segundos). */
const RETRY_AFTER_SECONDS = 15;

/** Lo que sigue respondiendo durante el mantenimiento: la salud (el escritorio la vigila). */
const ALLOWED_DURING_MAINTENANCE: ReadonlySet<string> = new Set(['/api/v1/health']);

/**
 * Modo mantenimiento durante una restauración (KRB-12): se cierran los sockets y la API
 * rechaza solicitudes nuevas, para que nadie escriba sobre una base que se está reemplazando
 * ni vea datos a medio restaurar. Las páginas (PWA, KDS) se siguen sirviendo.
 */
@Injectable()
export class MaintenanceModeService {
  private readonly logger = new Logger(MaintenanceModeService.name);
  private running = 0;

  constructor(private readonly events: EventsService) {}

  get active(): boolean {
    return this.running > 0;
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    this.running += 1;
    this.logger.warn('Modo mantenimiento: API y tiempo real en pausa');
    this.events.disconnectAll();
    try {
      return await operation();
    } finally {
      this.running -= 1;
      if (!this.active) this.logger.log('Fin del modo mantenimiento');
    }
  }
}

function pathOf(url: string): string {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

/** Middleware de Express: 503 con `MAINTENANCE_IN_PROGRESS` a la API mientras se restaura. */
export function maintenanceMiddleware(mode: { readonly active: boolean }) {
  return (
    request: IncomingMessage & { originalUrl?: string },
    response: ServerResponse,
    next: () => void,
  ): void => {
    const url = request.originalUrl ?? request.url ?? '/';
    const path = pathOf(url);
    if (!mode.active || !path.startsWith('/api/') || ALLOWED_DURING_MAINTENANCE.has(path)) {
      next();
      return;
    }
    const requestId = request.headers['x-request-id'];
    const body: ApiErrorBody = {
      statusCode: 503,
      error: 'Service Unavailable',
      message: MAINTENANCE_MESSAGE,
      code: ErrorCode.MAINTENANCE_IN_PROGRESS,
      path: url,
      timestamp: new Date().toISOString(),
      ...(typeof requestId === 'string' ? { requestId } : {}),
    };
    response.statusCode = 503;
    response.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  };
}
