import type { LoginResponse, RoleDto, UserDto } from '@karbon/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ApiClient,
  EventProbe,
  type Harness,
  loginWithPassword,
  startApp,
} from './integration/harness.js';

/**
 * Sesiones en terminales compartidas: el PIN no se adivina por fuerza bruta y un usuario
 * desactivado deja de recibir eventos en tiempo real aunque su celular siga abierto.
 */
describe('Seguridad de sesiones (integración)', () => {
  let harness: Harness;
  let admin: ApiClient;
  let waiter: UserDto;

  const pinLogin = (pin: string) =>
    request(harness.app.getHttpServer())
      .post('/api/v1/auth/pin-login')
      .send({ userId: waiter.id, pin });

  beforeAll(async () => {
    harness = await startApp();
    admin = await loginWithPassword(harness, 'admin', 'Admin123*');
    const roles = (await admin.get('/roles').expect(200)).body as RoleDto[];
    const waiterRole = roles.find((role) => role.code === 'WAITER');
    if (!waiterRole) throw new Error('Falta el rol WAITER en el seed');
    waiter = (
      await admin
        .post('/users', {
          name: 'Mesero Seguridad',
          username: 'mesero.seguridad',
          password: 'Clave-segura-123',
          pin: '7391',
          roleId: waiterRole.id,
        })
        .expect(201)
    ).body as UserDto;
  });

  afterAll(async () => {
    await harness.close();
  });

  it('cinco PIN errados bloquean la cuenta aunque el siguiente sea el correcto', async () => {
    // Pocas solicitudes en total: el límite por IP (10 por minuto) también aplica a la prueba.
    for (let attempt = 0; attempt < 5; attempt++) await pinLogin('0000').expect(401);
    const locked = await pinLogin('7391').expect(429);
    expect((locked.body as { code: string }).code).toBe('RATE_LIMITED');

    // El administrador asigna un PIN nuevo y la cuenta se desbloquea.
    await admin.patch(`/users/${waiter.id}`, { pin: '7392' }).expect(200);
    await pinLogin('7392').expect(200);
  });

  it('desactivar al usuario corta su conexión de tiempo real', async () => {
    const session = (await pinLogin('7392').expect(200)).body as LoginResponse;
    const probe = new EventProbe(harness, session.accessToken);
    await probe.connected();
    const disconnected = new Promise<string>((resolve) => {
      probe.socket.once('disconnect', resolve);
    });
    await admin.patch(`/users/${waiter.id}`, { isActive: false }).expect(200);
    expect(await disconnected).toBe('io server disconnect');
    // Y no puede renovar la sesión para reconectarse.
    await request(harness.app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);
    probe.close();
  });
});
