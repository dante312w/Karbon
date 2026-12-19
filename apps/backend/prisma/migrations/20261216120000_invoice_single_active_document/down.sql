-- Revierte 20261216120000_invoice_single_active_document (no lo aplica el migrador; ver
-- docs/DATABASE.md). Los duplicados que la migración anuló siguen anulados: un documento
-- anulado no se vuelve a activar.

DROP INDEX IF EXISTS "invoices_order_document_active_key";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216120000_invoice_single_active_document';
