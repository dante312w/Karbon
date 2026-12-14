import type {
  CashSessionSummaryDto,
  CategoryDto,
  InvoiceDto,
  OrderDto,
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
 * Carreras entre equipos que operan a la vez sobre la misma caja o el mismo pedido. Cada prueba
 * lanza las peticiones en paralelo y comprueba que el dinero cuadra: ningún pago, movimiento o
 * gasto puede quedar ligado a una caja ya cerrada sin contar en su arqueo.
 */
describe('Concurrencia de caja, cobros y facturas (integración)', () => {
  let harness: Harness;
  let admin: ApiClient;
  let laura: ApiClient;
  let cashier: ApiClient;
  let water: ProductDto;

  const status = (response: { status: number }): number => response.status;
  const current = async (): Promise<CashSessionSummaryDto | null> => {
    // Sin caja abierta la API responde `null`, que supertest entrega como cuerpo vacío.
    const body = (await cashier.get('/cash-sessions/current').expect(200))
      .body as Partial<CashSessionSummaryDto> | null;
    return body?.session ? (body as CashSessionSummaryDto) : null;
  };
  const openCash = async (): Promise<CashSessionSummaryDto> =>
    (await cashier.post('/cash-sessions/open', { openingAmount: 0 }).expect(201))
      .body as CashSessionSummaryDto;
  const closeIfOpen = async (): Promise<void> => {
    const session = await current();
    if (session) {
      await cashier
        .post(`/cash-sessions/${session.session.id}/close`, { countedCash: session.expectedCash })
        .expect(201);
    }
  };
  const newOrder = async (label: string): Promise<OrderDto> =>
    (
      await laura
        .post('/orders', { label, items: [{ productId: water.id, quantity: 1 }] })
        .expect(201)
    ).body as OrderDto;
  /** El arqueo guardado al cerrar debe coincidir con lo que hoy suma la sesión. */
  const assertBalanced = async (sessionId: string): Promise<void> => {
    const summary = (await cashier.get(`/cash-sessions/${sessionId}`).expect(200))
      .body as CashSessionSummaryDto;
    const recomputed =
      summary.session.openingAmount +
      summary.cashSales +
      summary.incomes -
      summary.withdrawals -
      summary.cashExpenses;
    expect(summary.session.status).toBe('CLOSED');
    expect(summary.expectedCash).toBe(recomputed);
  };

  beforeAll(async () => {
    harness = await startApp();
    admin = await loginWithPassword(harness, 'admin', 'Admin123*');
    laura = await loginWithPin(harness, 'Laura', '2222');
    cashier = await loginWithPin(harness, 'Camila', '1111');
    const categories = (await admin.get('/categories').expect(200)).body as CategoryDto[];
    water = (
      await admin
        .post('/products', {
          categoryId: categories[0]?.id,
          name: 'Agua concurrente',
          price: 500_000,
          sendToKitchen: false,
        })
        .expect(201)
    ).body as ProductDto;
    await closeIfOpen();
  });

  afterAll(async () => {
    await closeIfOpen();
    await harness.close();
  });

  it('dos aperturas simultáneas: solo una caja queda abierta', async () => {
    const results = await Promise.all([
      cashier.post('/cash-sessions/open', { openingAmount: 0 }),
      cashier.post('/cash-sessions/open', { openingAmount: 0 }),
    ]);
    expect(results.map(status).sort()).toEqual([201, 409]);
    await closeIfOpen();
  });

  it('cobros, movimientos y gastos mientras se cierra la caja nunca quedan fuera del arqueo', async () => {
    for (let round = 0; round < 6; round++) {
      const session = await openCash();
      const orders = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          newOrder(`Carrera ${String(round)}-${String(index)}`),
        ),
      );
      const payments = orders.map((order) =>
        cashier.post(`/orders/${order.id}/payments`, { method: 'CASH', amount: order.total }),
      );
      const movement = cashier.post('/cash-sessions/current/movements', {
        type: 'INCOME',
        amount: 100_000,
        description: 'Base extra',
      });
      const expense = cashier.post('/expenses', {
        category: 'Insumos',
        description: 'Hielo',
        amount: 50_000,
        paymentMethod: 'CASH',
        paidFromCash: true,
      });
      // El cierre sale después de que los cobros ya están en vuelo.
      await new Promise((resolve) => setTimeout(resolve, 5 * round));
      const close = cashier.post(`/cash-sessions/${session.session.id}/close`, {
        countedCash: 0,
      });
      const settled = await Promise.all([...payments, movement, expense, close]);
      // Cada operación o entra a la caja (2xx) o se rechaza por caja cerrada (409).
      for (const response of settled) expect([200, 201, 409]).toContain(status(response));
      await assertBalanced(session.session.id);
    }
  });

  it('dos cobros simultáneos del saldo exacto: solo uno pasa', async () => {
    await openCash();
    const order = await newOrder('Doble cobro');
    const results = await Promise.all([
      cashier.post(`/orders/${order.id}/payments`, { method: 'CARD', amount: order.total }),
      cashier.post(`/orders/${order.id}/payments`, { method: 'CARD', amount: order.total }),
    ]);
    expect(results.map(status).sort()).toEqual([201, 409]);
    const paid = (await cashier.get(`/orders/${order.id}`).expect(200)).body as OrderDto;
    expect(paid.status).toBe('PAID');
    expect(paid.paidAmount).toBe(order.total);
  });

  it('emitir dos veces a la vez el mismo documento no gasta dos consecutivos', async () => {
    const order = await newOrder('Doble factura');
    await cashier
      .post(`/orders/${order.id}/payments`, { method: 'CARD', amount: order.total })
      .expect(201);
    const results = await Promise.all([
      cashier.post(`/orders/${order.id}/invoices`, {}),
      cashier.post(`/orders/${order.id}/invoices`, {}),
    ]);
    for (const response of results) expect(status(response)).toBe(201);
    const [first, second] = results.map((response) => response.body as InvoiceDto);
    expect(first?.id).toBe(second?.id);
    const listed = (await cashier.get(`/invoices?orderId=${order.id}`).expect(200)).body as {
      items: InvoiceDto[];
    };
    expect(listed.items).toHaveLength(1);
  });
});
