import { Logger } from '@nestjs/common';
import { type OnGatewayConnection, type OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { ClientToServerEvents, ServerToClientEvents } from '@karbon/types';
import type { Socket } from 'socket.io';
import { extractBearerToken } from '../../common/auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { EventsService, type KarbonServer } from './events.service.js';
import { roomsFor } from './rooms.js';

type KarbonSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/** Margen máximo de un temporizador de Node (~24,8 días): por encima se desborda. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Canal de notificaciones. Autentica en el handshake, une el socket a sus salas y lo desconecta
 * cuando vence su access token: el cliente renueva la sesión y se reconecta con permisos al día.
 * Así un usuario desactivado o con otro rol no sigue recibiendo eventos con un token viejo.
 */
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly tokens: TokenService,
    private readonly events: EventsService,
  ) {}

  afterInit(server: KarbonServer): void {
    this.events.attach(server);
  }

  async handleConnection(socket: KarbonSocket): Promise<void> {
    const auth = socket.handshake.auth as { token?: unknown };
    const token =
      typeof auth.token === 'string'
        ? auth.token
        : extractBearerToken(socket.handshake.headers.authorization);
    try {
      if (!token) throw new Error('sin token');
      const user = this.tokens.verifyAccessToken(token);
      const expiresAt = this.tokens.expiresAt(token);
      if (expiresAt !== null) {
        const timer = setTimeout(
          () => {
            socket.disconnect(true);
          },
          Math.min(Math.max(expiresAt - Date.now(), 0), MAX_TIMER_MS),
        );
        socket.once('disconnect', () => {
          clearTimeout(timer);
        });
      }
      await socket.join(roomsFor(user));
    } catch {
      this.logger.debug(`Socket rechazado desde ${socket.handshake.address}`);
      socket.disconnect(true);
    }
  }
}
