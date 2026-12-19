# ADR 0023 — La licencia usa la hora más reciente que vio el servidor

- **Estado:** aceptada (riesgo de la ADR 0010 señalado en la auditoría del 14-12-2026)

## Contexto

Las licencias se validan sin internet (ADR 0010), así que la prueba de 30 días y el vencimiento dependen del reloj del PC. Bastaba con atrasar la fecha de Windows para seguir usando una prueba o una licencia vencida. Además, un reloj atrasado por error deja la caja, los pedidos y los reportes con fechas equivocadas.

## Decisión

- Nueva columna `restaurant_settings.license_clock_at`: la hora más reciente que vio el servidor. Se actualiza al consultar la licencia (al abrir pedidos y en Configuración), solo hacia adelante y como mucho una vez por minuto.
- La prueba y el vencimiento se calculan con **la mayor** entre el reloj del equipo y esa marca. Atrasar el reloj no devuelve días, ni permite activar una clave ya vencida.
- Si el reloj está más de un día detrás de la marca, `GET /license` devuelve `clockBehind: true` y Configuración → Sistema pide corregir la fecha de Windows. Los atrasos menores (cambios de hora, ajustes NTP) no avisan.
- Lo ya abierto se sigue pudiendo cobrar, como con cualquier licencia vencida (ADR 0010).

## Consecuencias

- Un reloj adelantado por error (por ejemplo, al año siguiente) adelanta la marca y puede dar la licencia por vencida antes de tiempo. Se corrige con soporte, después de arreglar el reloj:

  ```sql
  UPDATE restaurant_settings SET license_clock_at = NULL WHERE id = 1;
  ```

- No hay hora de referencia externa: quien edite la base de datos puede borrar la marca. Esa protección queda para la activación en línea, que es opcional (ADR 0010).
