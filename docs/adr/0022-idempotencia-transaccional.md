# ADR 0022 — La operación idempotente marca su clave dentro de su propia transacción

- **Estado:** aceptada (hallazgo KRB-06 de la auditoría del 14-12-2026)

## Contexto

`IdempotencyInterceptor` reserva la `Idempotency-Key`, ejecuta la operación y guarda la respuesta en un paso aparte. Si el servidor se cae después de confirmar la operación y antes de guardar la respuesta, la clave queda "en curso" sin respuesta. A los 2 minutos se daba por abandonada y el reintento de la cola offline volvía a ejecutar la operación: un pedido o un cobro duplicado.

## Decisión

- Nueva columna `idempotency_keys.committed_at`. Cada operación idempotente (crear pedido, agregar ítems, enviar a preparación, cobrar, movimiento de caja, gasto) la llena con `markIdempotentWrite(tx)` **dentro de su transacción de negocio**. Si la transacción confirma, la marca confirma con ella; si se revierte, la marca desaparece.
- El interceptor pasa la clave a la operación por `AsyncLocalStorage`. Los servicios no cambian de firma y sin cabecera no se hace nada.
- Al reintentar:
  - **Con respuesta guardada:** se devuelve esa respuesta, como antes.
  - **Confirmada sin respuesta:** `409 IDEMPOTENCY_ALREADY_APPLIED` ("La operación ya se registró; actualiza para ver el resultado"). Nunca se repite. La cola offline de los celulares la da por enviada.
  - **Sin confirmar y con más de 2 min:** se reclama y se ejecuta de nuevo, porque nunca se aplicó.
- Un error después de confirmar (por ejemplo, al publicar el evento) ya no libera la clave.

## Consecuencias

- Un reinicio en el peor momento ya no duplica pedidos ni cobros.
- En ese caso raro, el cliente no recibe el cuerpo de la respuesta original: debe consultar el estado (la cola offline lo hace al resincronizar).
- Una operación idempotente nueva debe llamar a `markIdempotentWrite(tx)` en su transacción. Sin esa llamada conserva la protección anterior (sin la garantía ante reinicios).
