import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { EventsService } from '../modules/realtime/events.service.js';
import {
  MAINTENANCE_MESSAGE,
  maintenanceMiddleware,
  MaintenanceModeService,
} from './maintenance-mode.js';

function call(active: boolean, url: string) {
  const response = {
    statusCode: 200,
    body: '',
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      this.body = chunk ?? '';
    },
  };
  const next = vi.fn();
  maintenanceMiddleware({ active })(
    { url, originalUrl: url, headers: {} } as unknown as IncomingMessage,
    response as unknown as ServerResponse,
    next,
  );
  return { response, next };
}

describe('maintenanceMiddleware', () => {
  it('no interviene fuera del mantenimiento', () => {
    expect(call(false, '/api/v1/orders').next).toHaveBeenCalledOnce();
  });

  it('rechaza la API con 503, MAINTENANCE_IN_PROGRESS y Retry-After', () => {
    const { response, next } = call(true, '/api/v1/orders?status=OPEN');
    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('15');
    expect(JSON.parse(response.body)).toMatchObject({
      code: 'MAINTENANCE_IN_PROGRESS',
      message: MAINTENANCE_MESSAGE,
    });
  });

  it('sigue respondiendo la salud y las páginas', () => {
    expect(call(true, '/api/v1/health').next).toHaveBeenCalledOnce();
    expect(call(true, '/app/index.html').next).toHaveBeenCalledOnce();
  });
});

describe('MaintenanceModeService', () => {
  it('cierra los sockets, queda activo durante la operación y se apaga aunque falle', async () => {
    const events = { disconnectAll: vi.fn() };
    const mode = new MaintenanceModeService(events as unknown as EventsService);
    let activeInside = false;
    await expect(
      mode.run(() => {
        activeInside = mode.active;
        return Promise.reject(new Error('pg_restore falló'));
      }),
    ).rejects.toThrow('pg_restore falló');
    expect(activeInside).toBe(true);
    expect(events.disconnectAll).toHaveBeenCalledOnce();
    expect(mode.active).toBe(false);
  });
});
