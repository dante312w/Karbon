# ADR 0020 — La aplicación trabaja con PostgreSQL en UTC; las fechas del negocio usan la zona de la configuración

- **Estado:** aceptada (hallazgo KRB-18, encontrado el 15-12-2026 al probar la migración de la ADR 0019; incluye KRB-16)

## Contexto

El adaptador de Prisma para `pg` envía las fechas como texto sin zona horaria, y PostgreSQL las interpreta en la zona de la sesión. En CI y Docker el servidor está en UTC y todo cuadra. En cambio, el PostgreSQL embebido del instalador de escritorio se crea con `initdb`, que toma la zona de Windows (`America/Bogota` en Colombia). Ahí cada fecha que guarda la aplicación (cierre de pedidos, caja, auditoría, vencimientos) quedaba **5 horas adelantada**. Las que pone la base con `now()` sí quedaban bien. Por eso los reportes contaban como del día siguiente las ventas desde las 7:00 p. m., y las horas se veían corridas.

Además, la vigencia de los rangos de numeración se comparaba con `CURRENT_DATE`, que en UTC cambia de día a las 7:00 p. m. en Colombia (KRB-16).

## Decisión

- **Toda conexión de la aplicación** (backend y seed) abre la sesión con `TimeZone=UTC` (`createPgAdapter`, `-c TimeZone=UTC`). Así funciona igual en cualquier servidor, también en uno que el cliente administre.
- **El PostgreSQL embebido** arranca con `-c timezone=UTC`, igual que Docker y CI.
- **Las fechas del negocio** ("hoy" de los reportes y vigencia de rangos) se calculan con `businessDate(timezone)` en la zona de la configuración y se pasan como parámetro. Ninguna consulta usa `CURRENT_DATE`.
- **Las pruebas de integración** corren con la base en `America/Bogota` (`global-setup`), como un PC de caja. `test/timezone.int.test.ts` demuestra el corrimiento sin la corrección y lo descarta con ella.

## Consecuencias

- Las fechas quedan exactas sin importar la zona del servidor.
- Una instalación de escritorio que se haya usado antes de esta corrección tiene corridas 5 horas las fechas escritas por la aplicación. No se corrigen automáticamente, porque no se puede distinguir cuáles escribió la app y cuáles la base. Si existe alguna, hay que revisarla caso por caso.
