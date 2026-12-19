-- Revierte 20261216140000_idempotency_committed_at (no lo aplica el migrador; ver
-- docs/DATABASE.md). Se pierde la marca de operaciones confirmadas sin respuesta guardada.

ALTER TABLE "idempotency_keys" DROP COLUMN "committed_at";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216140000_idempotency_committed_at';
