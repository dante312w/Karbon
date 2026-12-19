-- Idempotencia dentro de la transacción de negocio (KRB-06, ADR 0022): la operación marca su
-- clave al confirmar, así un reintento nunca la vuelve a ejecutar aunque falte la respuesta.
ALTER TABLE "idempotency_keys" ADD COLUMN "committed_at" TIMESTAMPTZ(3);
