import { AsyncLocalStorage } from 'node:async_hooks';
import type { Tx } from '../../prisma/prisma.types.js';

interface IdempotencyContext {
  userId: string;
  key: string;
}

/** Clave de la petición idempotente en curso (la fija `IdempotencyInterceptor`). */
export const idempotencyContext = new AsyncLocalStorage<IdempotencyContext>();

/**
 * Marca la clave como confirmada dentro de la transacción que escribe la operación (KRB-06):
 * si la transacción confirma, la marca también; si se revierte, la marca desaparece con ella.
 * Así un reintento distingue con certeza "nunca se aplicó" de "se aplicó, pero falta la
 * respuesta guardada" y jamás ejecuta dos veces un cobro o un pedido. Sin petición
 * idempotente en curso no hace nada.
 */
export async function markIdempotentWrite(tx: Tx): Promise<void> {
  const context = idempotencyContext.getStore();
  if (!context) return;
  await tx.idempotencyKey.updateMany({
    where: { userId: context.userId, key: context.key, committedAt: null },
    data: { committedAt: new Date() },
  });
}
