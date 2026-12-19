import type { ApiErrorBody, CategoryDto, OrderDto, ProductDto } from '@karbon/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  type ApiClient,
  type Harness,
  loginWithPassword,
  loginWithPin,
  startApp,
} from './integration/harness.js';

/**
 * Idempotencia dentro de la transacción de negocio (KRB-06, ADR 0022). Se simula el peor
 * momento para un reinicio: la operación ya confirmó, pero su respuesta no alcanzó a guardarse.
 */
describe('Idempotencia transaccional (integración)', () => {
  let harness: Harness;
  let prisma: PrismaService;
  let waiter: ApiClient;
  let product: ProductDto;

  const createOrder = (label: string, key: string) =>
    waiter.post(
      '/orders',
      { label, items: [{ productId: product.id, quantity: 1 }] },
      {
        'Idempotency-Key': key,
      },
    );
  const ordersLabeled = async (label: string): Promise<number> =>
    prisma.order.count({ where: { label } });
  /** Deja la clave como si el servidor se hubiera reiniciado hace 3 minutos sin guardar nada. */
  const simulateCrash = async (key: string): Promise<void> => {
    await prisma.idempotencyKey.updateMany({
      where: { key },
      data: {
        statusCode: null,
        response: undefined,
        createdAt: new Date(Date.now() - 3 * 60 * 1000),
      },
    });
    await prisma.$executeRaw`UPDATE idempotency_keys SET response = NULL WHERE key = ${key}`;
  };

  beforeAll(async () => {
    harness = await startApp();
    prisma = harness.app.get(PrismaService);
    const admin = await loginWithPassword(harness, 'admin', 'Admin123*');
    waiter = await loginWithPin(harness, 'Laura', '2222');
    const categories = (await admin.get('/categories').expect(200)).body as CategoryDto[];
    product = (
      await admin
        .post('/products', {
          categoryId: categories[0]?.id,
          name: 'Tinto idempotente',
          price: 300_000,
          sendToKitchen: false,
        })
        .expect(201)
    ).body as ProductDto;
  });

  afterAll(async () => {
    await harness.close();
  });

  it('la operación marca su clave como confirmada en la misma transacción', async () => {
    await createOrder('Idem confirmada', 'idem-confirmada-0001').expect(201);
    const stored = await prisma.idempotencyKey.findFirstOrThrow({
      where: { key: 'idem-confirmada-0001' },
    });
    expect(stored.committedAt).not.toBeNull();
    expect(stored.statusCode).toBe(201);
  });

  it('confirmada sin respuesta guardada: el reintento no la repite', async () => {
    await createOrder('Idem reinicio', 'idem-reinicio-0001').expect(201);
    await simulateCrash('idem-reinicio-0001');

    const retry = await createOrder('Idem reinicio', 'idem-reinicio-0001').expect(409);
    expect((retry.body as ApiErrorBody).code).toBe('IDEMPOTENCY_ALREADY_APPLIED');
    expect(await ordersLabeled('Idem reinicio')).toBe(1);
  });

  it('sin confirmar (se cayó antes del commit): el reintento sí la ejecuta', async () => {
    await createOrder('Idem abandonada', 'idem-abandonada-0001').expect(201);
    // Se borra el pedido y la marca: como si la transacción nunca hubiera confirmado.
    const order = (await prisma.order.findFirstOrThrow({
      where: { label: 'Idem abandonada' },
    })) as unknown as OrderDto;
    await prisma.orderItem.deleteMany({ where: { orderId: order.id } });
    await prisma.order.delete({ where: { id: order.id } });
    await simulateCrash('idem-abandonada-0001');
    await prisma.idempotencyKey.updateMany({
      where: { key: 'idem-abandonada-0001' },
      data: { committedAt: null },
    });

    await createOrder('Idem abandonada', 'idem-abandonada-0001').expect(201);
    expect(await ordersLabeled('Idem abandonada')).toBe(1);
  });

  it('un rechazo de negocio libera la clave para reintentar', async () => {
    const rejected = await waiter.post(
      '/orders',
      { label: 'Idem rechazada', items: [{ productId: product.id, quantity: 0 }] },
      {
        'Idempotency-Key': 'idem-rechazada-0001',
      },
    );
    expect(rejected.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.idempotencyKey.count({ where: { key: 'idem-rechazada-0001' } })).toBe(0);
  });
});
