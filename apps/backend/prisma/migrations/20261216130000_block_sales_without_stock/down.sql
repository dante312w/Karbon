-- Revierte 20261216130000_block_sales_without_stock (no lo aplica el migrador; ver
-- docs/DATABASE.md). Se pierde la opción: la venta vuelve a permitirse siempre.

ALTER TABLE "restaurant_settings" DROP COLUMN "block_sales_without_stock";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216130000_block_sales_without_stock';
