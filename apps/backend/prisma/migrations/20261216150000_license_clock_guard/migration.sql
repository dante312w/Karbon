-- Reloj de la licencia (ADR 0023): la hora más reciente que vio el servidor. La prueba y el
-- vencimiento se calculan con la mayor entre esta y la del equipo, así atrasar el reloj no
-- devuelve días de licencia.
ALTER TABLE "restaurant_settings" ADD COLUMN "license_clock_at" TIMESTAMPTZ(3);
