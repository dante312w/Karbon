import {
  type AddOrderItemsRequest,
  type CreateOrderRequest,
  ErrorCode,
  type OrderDto,
} from '@karbon/types';
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import { v7 as uuidv7 } from 'uuid';
import type { KarbonApi } from '../api';
import { ApiError, NetworkError } from '../http-client';

export type OutboxOperation =
  | { kind: 'createOrder'; body: CreateOrderRequest & { id: string } }
  | { kind: 'addItems'; orderId: string; body: AddOrderItemsRequest };

export interface OutboxEntry {
  /** También es la Idempotency-Key: reenviar nunca duplica. */
  id: string;
  createdAt: number;
  operation: OutboxOperation;
  attempts: number;
  /** Rechazada por el servidor (p. ej. mesa ocupada): requiere revisión del mesero. */
  failed: boolean;
  lastError: string | null;
  /**
   * Mesero que la tomó. Solo se reenvía con su sesión: con otra, la clave de idempotencia (que
   * es por usuario) no protegería de duplicados y el pedido quedaría a nombre de otro mesero.
   * `null` o ausente en entradas antiguas: cualquiera la reenvía.
   */
  userId?: string | null;
}

/** El servidor no pudo procesarla ahora, pero no la rechazó: se reintenta más tarde. */
function isTransient(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (!(error instanceof ApiError)) return false;
  return (
    error.status === 401 ||
    error.status === 429 ||
    error.status >= 500 ||
    error.code === ErrorCode.IDEMPOTENCY_IN_PROGRESS
  );
}

/** La operación ya se registró en el servidor en un intento anterior (KRB-06). */
function isAlreadyApplied(error: unknown): boolean {
  return error instanceof ApiError && error.code === ErrorCode.IDEMPOTENCY_ALREADY_APPLIED;
}

interface OutboxSchema extends DBSchema {
  entries: { key: string; value: OutboxEntry };
}

export interface SendResult {
  queued: boolean;
  order: OrderDto | null;
}

/**
 * Cola de operaciones pendientes en IndexedDB. Disponible también en HTTP (sin Service Worker),
 * así que un mesero nunca pierde un pedido por una caída de WiFi.
 */
export class Outbox {
  private readonly db: Promise<IDBPDatabase<OutboxSchema>>;
  private readonly listeners = new Set<() => void>();
  private flushing: Promise<void> | null = null;

  constructor(name = 'karbon-outbox') {
    this.db = openDB<OutboxSchema>(name, 1, {
      upgrade(database) {
        database.createObjectStore('entries', { keyPath: 'id' });
      },
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async list(): Promise<OutboxEntry[]> {
    const entries = await (await this.db).getAll('entries');
    return entries.sort((a, b) => a.createdAt - b.createdAt);
  }

  async enqueue(
    operation: OutboxOperation,
    id: string = uuidv7(),
    userId: string | null = null,
  ): Promise<OutboxEntry> {
    const entry: OutboxEntry = {
      id,
      createdAt: Date.now(),
      operation,
      attempts: 0,
      failed: false,
      lastError: null,
      userId,
    };
    await (await this.db).put('entries', entry);
    this.notify();
    return entry;
  }

  async remove(id: string): Promise<void> {
    await (await this.db).delete('entries', id);
    this.notify();
  }

  /** Intenta en línea; si no hay red, encola para reenviar después. */
  async send(
    api: KarbonApi,
    operation: OutboxOperation,
    userId: string | null = null,
  ): Promise<SendResult> {
    const key = uuidv7();
    try {
      return { queued: false, order: await execute(api, operation, key) };
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      await this.enqueue(operation, key, userId);
      return { queued: true, order: null };
    }
  }

  /** Entradas que puede reenviar este usuario (las suyas y las antiguas sin dueño). */
  async listFor(userId: string | null): Promise<OutboxEntry[]> {
    return (await this.list()).filter((entry) => belongsTo(entry, userId));
  }

  /**
   * Reenvía en orden las entradas del usuario de la sesión. Ante un error pasajero (sin red,
   * sesión vencida, servidor reiniciando, operación original aún en curso) se detiene sin
   * marcar nada como fallido, para respetar el orden (crear antes de agregar). Solo un rechazo
   * de negocio (4xx) queda marcado para que el mesero decida.
   */
  flush(api: KarbonApi, userId: string | null = null): Promise<void> {
    this.flushing ??= (async () => {
      for (const entry of await this.listFor(userId)) {
        if (entry.failed) continue;
        try {
          await execute(api, entry.operation, entry.id);
          await this.remove(entry.id);
        } catch (error) {
          if (isAlreadyApplied(error)) {
            // El servidor ya la aplicó (solo faltó guardar su respuesta): no es un rechazo.
            await this.remove(entry.id);
            continue;
          }
          const transient = isTransient(error);
          const database = await this.db;
          await database.put('entries', {
            ...entry,
            attempts: entry.attempts + 1,
            failed: !transient,
            lastError: error instanceof Error ? error.message : String(error),
          });
          this.notify();
          if (transient) break;
        }
      }
    })().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function belongsTo(entry: OutboxEntry, userId: string | null): boolean {
  return entry.userId === undefined || entry.userId === null || entry.userId === userId;
}

function execute(api: KarbonApi, operation: OutboxOperation, key: string): Promise<OrderDto> {
  return operation.kind === 'createOrder'
    ? api.orders.create(operation.body, key)
    : api.orders.addItems(operation.orderId, operation.body, key);
}

export function newClientId(): string {
  return uuidv7();
}
