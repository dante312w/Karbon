import type { ApiErrorBody, LicenseStatusDto, ProductDto } from '@karbon/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  type ApiClient,
  type Harness,
  loginWithPassword,
  loginWithPin,
  startApp,
} from './integration/harness.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Atrasar el reloj del equipo no alarga la prueba ni la licencia (ADR 0023). */
describe('Licencia con el reloj atrasado (integración)', () => {
  let harness: Harness;
  let prisma: PrismaService;
  let admin: ApiClient;
  let waiter: ApiClient;

  beforeAll(async () => {
    harness = await startApp();
    prisma = harness.app.get(PrismaService);
    admin = await loginWithPassword(harness, 'admin', 'Admin123*');
    waiter = await loginWithPin(harness, 'Laura', '2222');
  });

  afterAll(async () => {
    await prisma.restaurantSettings.update({ where: { id: 1 }, data: { licenseClockAt: null } });
    await harness.close();
  });

  it('guarda la hora vista y no avisa con el reloj al día', async () => {
    const status = (await admin.get('/license').expect(200)).body as LicenseStatusDto;
    expect(status.clockBehind).toBe(false);
    const settings = await prisma.restaurantSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings.licenseClockAt).not.toBeNull();
  });

  it('si el servidor ya vio una fecha posterior al fin de la prueba, sigue vencida', async () => {
    // Equivale a haber usado el sistema 40 días y luego atrasar el reloj de Windows.
    await prisma.restaurantSettings.update({
      where: { id: 1 },
      data: { licenseClockAt: new Date(Date.now() + 40 * DAY_MS) },
    });
    const status = (await admin.get('/license').expect(200)).body as LicenseStatusDto;
    expect(status).toMatchObject({ state: 'EXPIRED', trialDaysLeft: 0, clockBehind: true });

    const products = (await waiter.get('/products').expect(200)).body as ProductDto[];
    const blocked = await waiter
      .post('/orders', {
        label: 'Reloj atrasado',
        items: [{ productId: products[0]?.id, quantity: 1 }],
      })
      .expect(402);
    expect((blocked.body as ApiErrorBody).code).toBe('LICENSE_INVALID');
  });

  it('la marca nunca retrocede', async () => {
    const before = await prisma.restaurantSettings.findUniqueOrThrow({ where: { id: 1 } });
    await admin.get('/license').expect(200);
    const after = await prisma.restaurantSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(after.licenseClockAt).toEqual(before.licenseClockAt);
  });
});
