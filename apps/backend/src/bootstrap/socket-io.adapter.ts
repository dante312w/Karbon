import type { INestApplicationContext } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import { lanOriginChecker } from './cors.js';

/**
 * Adaptador Socket.io con la misma política CORS de red local que la API REST. `accepts`
 * aplica el modo solo HTTPS: Socket.io atiende sus rutas antes que los middlewares de Express.
 */
export class LanSocketIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly corsOriginsSetting: string,
    private readonly accepts: (request: IncomingMessage) => boolean = () => true,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    // IoAdapter completa los valores por defecto de socket.io (path, etc.) sobre estas opciones.
    const merged = {
      ...options,
      cors: { origin: lanOriginChecker(this.corsOriginsSetting) },
      pingInterval: 20_000,
      pingTimeout: 20_000,
      // Cubre el sondeo (polling) y la conexión directa por WebSocket.
      allowRequest: (request, callback) => {
        callback(null, this.accepts(request));
      },
    } as ServerOptions;
    return super.createIOServer(port, merged);
  }
}
