-- Revierte 20261216150000_license_clock_guard (no lo aplica el migrador; ver docs/DATABASE.md).
-- Sin la columna, la licencia vuelve a depender solo del reloj del equipo.

ALTER TABLE "restaurant_settings" DROP COLUMN "license_clock_at";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216150000_license_clock_guard';
