-- Política de stock negativo (KRB-14, ADR 0021): por defecto se puede vender aunque el inventario
-- no alcance (el kardex queda en negativo y se marca); con esta opción se bloquea la venta.
ALTER TABLE "restaurant_settings" ADD COLUMN "block_sales_without_stock" BOOLEAN NOT NULL DEFAULT false;
