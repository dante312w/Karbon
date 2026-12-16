# ADR 0019 — Un solo documento vigente por pedido, garantizado por la base de datos

- **Estado:** aceptada (recomendación de KRB-02 en la auditoría del 14-12-2026)

## Contexto

Dos emisiones simultáneas del mismo pedido podían generar dos documentos y gastar dos consecutivos (KRB-02). La corrección en el código bloquea el pedido (`FOR UPDATE`) y vuelve a verificar dentro de la transacción, pero la base de datos seguía aceptando un segundo documento vigente si otra ruta de código, un script o un cambio futuro se saltaba ese bloqueo. Además, una instalación que emitió documentos antes de la corrección puede tener duplicados.

## Decisión

- **Índice único parcial** `invoices_order_document_active_key` sobre `invoices(order_id, document_type) WHERE status <> 'VOIDED'`. Es la misma regla que ya aplica el servicio: un documento vigente por pedido y tipo. Anular uno y emitir otro sigue funcionando, porque los anulados no cuentan.
- **Duplicados existentes:** la migración conserva el primero emitido (por `issued_at`, número e id) y anula los demás (`status = VOIDED`, `voided_at = now()`). Cada anulación queda en `audit_logs` como `invoice.void`, sin usuario, con `automatic: true` y el número que queda vigente. Así la actualización nunca falla por datos viejos. Solo pueden existir documentos locales (tiquete y POS equivalente), porque la facturación electrónica todavía no emite.
- **Servicio:** si la base rechaza el documento por el índice (P2002), se devuelve el documento que ganó en lugar de un error, como en la emisión doble ya cubierta.
- **Reversión:** `down.sql` quita el índice. Los duplicados anulados siguen anulados, porque un documento anulado no se reactiva.

## Consecuencias

- Una venta no puede quedar con dos documentos vigentes del mismo tipo, aunque falle el código.
- Si una instalación tenía duplicados, verá anulaciones automáticas en la auditoría con fecha de la actualización. Los consecutivos ya gastados no se recuperan, igual que con cualquier anulación.
