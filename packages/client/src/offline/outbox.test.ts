import 'fake-indexeddb/auto';
import type { OrderDto } from '@karbon/types';
import { describe, expect, it, vi } from 'vitest';
import type { KarbonApi } from '../api';
import { ApiError, NetworkError } from '../http-client';
import { Outbox } from './outbox';

function fakeApi(create: (key?: string) => Promise<OrderDto>): KarbonApi {
  return {
    orders: { create: vi.fn((_body: unknown, key?: string) => create(key)), addItems: vi.fn() },
  } as unknown as KarbonApi;
}

const ORDER = { id: 'o1', number: 1 } as OrderDto;
const operation = { kind: 'createOrder' as const, body: { id: 'o1', label: 'Mesa 1' } };

describe('Outbox', () => {
  it('envía en línea sin encolar cuando hay conexión', async () => {
    const outbox = new Outbox(`test-${Math.random()}`);
    const result = await outbox.send(
      fakeApi(() => Promise.resolve(ORDER)),
      operation,
    );
    expect(result).toEqual({ queued: false, order: ORDER });
    expect(await outbox.list()).toHaveLength(0);
  });

  it('encola sin red y reenvía con la misma clave de idempotencia', async () => {
    const outbox = new Outbox(`test-${Math.random()}`);
    const keys: (string | undefined)[] = [];
    let online = false;
    const api = fakeApi((key) => {
      keys.push(key);
      return online
        ? Promise.resolve(ORDER)
        : Promise.reject(new NetworkError(new TypeError('offline')));
    });

    const result = await outbox.send(api, operation);
    expect(result.queued).toBe(true);
    expect(await outbox.list()).toHaveLength(1);

    online = true;
    await outbox.flush(api);
    expect(await outbox.list()).toHaveLength(0);
    expect(keys[0]).toBe(keys[1]);
  });

  it('marca como fallida una operación rechazada por el servidor', async () => {
    const outbox = new Outbox(`test-${Math.random()}`);
    await outbox.enqueue(operation);
    await outbox.flush(
      fakeApi(() => Promise.reject(new ApiError(409, 'TABLE_OCCUPIED', 'Mesa ocupada'))),
    );
    const [entry] = await outbox.list();
    expect(entry?.failed).toBe(true);
    expect(entry?.lastError).toBe('Mesa ocupada');
  });

  it('si el servidor ya la había aplicado, la saca de la cola sin marcarla como fallida', async () => {
    const outbox = new Outbox(`test-${Math.random()}`);
    await outbox.enqueue(operation);
    await outbox.flush(
      fakeApi(() =>
        Promise.reject(new ApiError(409, 'IDEMPOTENCY_ALREADY_APPLIED', 'Ya se registró')),
      ),
    );
    expect(await outbox.list()).toHaveLength(0);
  });

  it.each([
    ['sesión vencida', new ApiError(401, 'UNAUTHENTICATED', 'Sesión requerida')],
    ['operación original en curso', new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'En curso')],
    ['servidor reiniciando', new ApiError(500, 'INTERNAL', 'Error')],
  ])('con %s no la marca como fallida y conserva el orden', async (_case, error) => {
    const outbox = new Outbox(`test-${Math.random()}`);
    await outbox.enqueue(operation, 'a', 'u1');
    await outbox.enqueue(operation, 'b', 'u1');
    const api = fakeApi(() => Promise.reject(error));
    await outbox.flush(api, 'u1');
    const entries = await outbox.list();
    expect(entries.map((entry) => entry.failed)).toEqual([false, false]);
    // Se detuvo en la primera: la segunda ni se intentó.
    expect(api.orders.create).toHaveBeenCalledTimes(1);
  });

  it('en un celular compartido solo reenvía lo del mesero de la sesión', async () => {
    const outbox = new Outbox(`test-${Math.random()}`);
    await outbox.enqueue(operation, 'de-laura', 'laura');
    const api = fakeApi(() => Promise.resolve(ORDER));
    await outbox.flush(api, 'camila');
    expect(api.orders.create).not.toHaveBeenCalled();
    expect(await outbox.listFor('camila')).toHaveLength(0);
    await outbox.flush(api, 'laura');
    expect(await outbox.list()).toHaveLength(0);
  });
});
