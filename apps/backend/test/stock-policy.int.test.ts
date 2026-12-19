import type {
  ApiErrorBody,
  CashSessionSummaryDto,
  CategoryDto,
  IngredientDto,
  InventoryMovementDto,
  OrderDto,
  Paginated,
  ProductDto,
} from '@karbon/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ApiClient,
  type Harness,
  loginWithPassword,
  loginWithPin,
  startApp,
} from './integration/harness.js';

/**
 * Política de stock negativo (KRB-14, ADR 0021). Por defecto se vende aunque el inventario no
 * alcance y el kardex queda en negativo; con la opción activa, no se pueden agregar productos
 * cuyos insumos no alcanzan, contando lo que ya piden los pedidos abiertos.
 */
describe('Política de stock negativo (integración)', () => {
  let harness: Harness;
  let admin: ApiClient;
  let waiter: ApiClient;
  let cashier: ApiClient;
  let lemon: IngredientDto;
  let lemonade: ProductDto;

  const newOrder = (label: string, quantity: number) =>
    waiter.post('/orders', { label, items: [{ productId: lemonade.id, quantity }] });
  const setBlocking = async (enabled: boolean): Promise<void> => {
    await admin.patch('/settings', { blockSalesWithoutStock: enabled }).expect(200);
  };
  const cancelOrder = async (order: OrderDto): Promise<void> => {
    const current = (await waiter.get(`/orders/${order.id}`).expect(200)).body as OrderDto;
    await admin
      .post(`/orders/${order.id}/cancel`, { version: current.version, reason: 'Prueba' })
      .expect(201);
  };

  beforeAll(async () => {
    harness = await startApp();
    admin = await loginWithPassword(harness, 'admin', 'Admin123*');
    waiter = await loginWithPin(harness, 'Laura', '2222');
    cashier = await loginWithPin(harness, 'Camila', '1111');
    lemon = (
      await admin
        .post('/ingredients', { name: 'Limón de prueba', unit: 'UNIT', initialStock: 2, cost: 300 })
        .expect(201)
    ).body as IngredientDto;
    const categories = (await admin.get('/categories').expect(200)).body as CategoryDto[];
    lemonade = (
      await admin
        .post('/products', {
          categoryId: categories[0]?.id,
          name: 'Limonada de prueba',
          price: 500_000,
          sendToKitchen: false,
          trackInventory: true,
        })
        .expect(201)
    ).body as ProductDto;
    await admin
      .put(`/products/${lemonade.id}/recipe`, { items: [{ ingredientId: lemon.id, quantity: 1 }] })
      .expect(200);
  });

  afterAll(async () => {
    await setBlocking(false);
    await harness.close();
  });

  it('por defecto la opción está apagada', async () => {
    const settings = (await admin.get('/settings').expect(200)).body as {
      blockSalesWithoutStock: boolean;
    };
    expect(settings.blockSalesWithoutStock).toBe(false);
  });

  it('con la opción activa no deja pedir más de lo que hay, contando los pedidos abiertos', async () => {
    await setBlocking(true);
    const tooMany = await newOrder('Sin limones', 3).expect(409);
    expect((tooMany.body as ApiErrorBody).code).toBe('INSUFFICIENT_STOCK');
    expect((tooMany.body as ApiErrorBody).message).toContain('Limón de prueba (faltan 1)');

    const first = (await newOrder('Dos limonadas', 2).expect(201)).body as OrderDto;
    // Los dos limones ya están comprometidos en un pedido abierto.
    await newOrder('Otra limonada', 1).expect(409);

    const item = first.items[0];
    if (!item) throw new Error('El pedido no tiene ítems');
    const more = await waiter
      .patch(`/orders/${first.id}/items/${item.id}`, { version: first.version, quantity: 3 })
      .expect(409);
    expect((more.body as ApiErrorBody).code).toBe('INSUFFICIENT_STOCK');
    // Bajar la cantidad siempre se permite y libera inventario.
    const fewer = (
      await waiter
        .patch(`/orders/${first.id}/items/${item.id}`, { version: first.version, quantity: 1 })
        .expect(200)
    ).body as OrderDto;
    const second = (await newOrder('Ahora sí', 1).expect(201)).body as OrderDto;
    await cancelOrder(fewer);
    await cancelOrder(second);
  });

  it('con la opción apagada se vende igual y el kardex queda en negativo', async () => {
    await setBlocking(false);
    const order = (await newOrder('Tres limonadas', 3).expect(201)).body as OrderDto;
    const current = (await cashier.get('/cash-sessions/current').expect(200))
      .body as Partial<CashSessionSummaryDto> | null;
    if (!current?.session) {
      await cashier.post('/cash-sessions/open', { openingAmount: 0 }).expect(201);
    }
    await cashier
      .post(`/orders/${order.id}/payments`, { method: 'CARD', amount: order.total })
      .expect(201);
    if (!current?.session) {
      // Deja la caja como estaba para las demás pruebas.
      const opened = (await cashier.get('/cash-sessions/current').expect(200))
        .body as CashSessionSummaryDto;
      await cashier
        .post(`/cash-sessions/${opened.session.id}/close`, { countedCash: opened.expectedCash })
        .expect(201);
    }

    const kardex = (
      await admin.get(`/inventory/movements?ingredientId=${lemon.id}&type=SALE`).expect(200)
    ).body as Paginated<InventoryMovementDto>;
    expect(kardex.items[0]?.balanceAfter).toBe(-1);
  });
});
