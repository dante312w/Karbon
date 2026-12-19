# Auditoría integral de Karbon POS

- **Fecha:** 14 de diciembre de 2026
- **Commit auditado:** `a8d2c07` (`origin/develop`, "Merge pull request #8"), descargado con `git fetch` + `git merge --ff-only` en la rama local `develop`.
- **Correcciones:** rama `fix/auditoria-integridad`, commit `0b6e39f` sobre `a8d2c07`, publicada en GitHub (PR hacia `develop` pendiente; ver §9).
- **Alcance:** backend, cliente compartido, PWA, escritorio/instalador, base de datos, CI y repositorio. Guía seguida: `Auditorias/AuditoriaKarbon.txt`.
- **Método:** lectura de código + pruebas automáticas reales contra `karbon_test` (Postgres 18 en Docker). Cada hallazgo indica si se verificó con prueba o solo por inspección.

---

## 0. Línea base

| Aspecto                         | Estado                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PC antes de la auditoría        | Rama `feature/table-operations` (`ec4cac3`), **divergida 15/15** de su remota y con 1 archivo sin guardar (`packages/client/src/index.ts`, quitaba el export `useMergeTables`).                                                                                                                                       |
| Contenido local vs GitHub       | Comprobado commit a commit: los 15 commits locales son **copias reescritas** (mismo árbol) de commits ya presentes en `origin/develop`. El commit local de unión de mesas (`83f1c14`) tiene el mismo árbol que `67a417e` de develop. **No se perdió trabajo.**                                                        |
| Cambio sin guardar              | En HEAD local `index.ts` exportaba `./react/use-merge-tables`, archivo que no existía en ese commit: **ese commit no compilaba** (H-12). El cambio sin guardar era el parche para que compilara. Quedó respaldado en el scratchpad (`cambio-local-index.patch`) y descartado, porque en develop el archivo sí existe. |
| `develop` local                 | Estaba 19 commits atrás; se adelantó a `a8d2c07` sin conflictos.                                                                                                                                                                                                                                                      |
| `main` (rama de producción)     | Solo contiene `48b7e73 docs: add project README`. **No tiene código.** El PR #5 develop→main sigue abierto. `main` no está protegida (API: _Branch not protected_).                                                                                                                                                   |
| Historial reescrito             | Sí: el reflog muestra `rebase` sobre `origin/develop` el 2026-10-03 que produjo copias con otros hashes; la remota `feature/table-operations` (`727268d`) y la local divergen.                                                                                                                                        |
| CI                              | `.github/workflows/ci.yml` existe solo en develop. **GitHub registra 0 ejecuciones y 0 workflows** (`actions/runs total_count = 0`), y el commit auditado no tiene checks. Los PR #1–#8 se fusionaron **sin CI**.                                                                                                     |
| Dependabot                      | `dependabot.yml` existe solo en develop; Dependabot lee la rama por defecto (`main`), que no lo tiene: **inactivo**.                                                                                                                                                                                                  |
| Visibilidad                     | El repositorio es **público** (`visibility: public`) aunque el paquete es `UNLICENSED` e incluye `Propuesta/Propuesta_Karbon_POS.pdf` y capturas comerciales. No se encontraron secretos versionados (`.env`, `.pem`, `.key`, `.secrets/`, `server.json`).                                                            |
| Compilación del commit auditado | `npm run check` en verde: 22 tareas, **201 pruebas unitarias** (1 advertencia de lint en `apps/desktop`).                                                                                                                                                                                                             |
| Integración                     | `npm run test:int`: **97/97** en verde (10 archivos).                                                                                                                                                                                                                                                                 |
| Entorno de pruebas              | El puerto de desarrollo `55432` quedó dentro de un rango reservado por Windows/Hyper-V (`55369–55468`), por eso `npm run db:up` falla en este PC. Se usó un contenedor temporal `karbon-audit-pg` en `127.0.0.1:25432` con `TEST_DATABASE_URL`.                                                                       |

---

## 1. Resumen ejecutivo

Karbon es un producto sólido en arquitectura (monorepo ordenado, reglas de negocio en el servidor, bloqueo optimista, kardex inmutable, migraciones reversibles, 300 pruebas automáticas) y muy por encima de un prototipo. Pero la auditoría encontró y **demostró con pruebas** fallos que afectan el dinero:

1. **Cobros, movimientos y gastos podían quedar ligados a una caja ya cerrada y fuera del arqueo** (H-01). En la prueba, una caja cerró con $1.000 esperados cuando tenía $33.278 en ventas en efectivo ligadas. **Corregido.**
2. **Dos emisiones simultáneas del mismo tiquete generaban dos documentos y gastaban dos consecutivos.** **Corregido.**
3. El PIN de 4 dígitos se podía adivinar repartiendo intentos (sin bloqueo por cuenta), los sockets seguían recibiendo eventos con tokens vencidos o de usuarios desactivados, y la cola offline podía reenviar el pedido de un mesero con la sesión de otro (duplicando ítems). **Corregido.**

Quedan pendientes, fuera del alcance de una corrección de código:

- **Cumplimiento DIAN:** Karbon emite tiquetes POS **locales** (sin transmisión, sin CUDE). Según la Resolución DIAN 000165 de 2023 el tiquete POS debe ser **documento equivalente electrónico** transmitido a la DIAN; los calendarios publicados vencieron en 2024. **Bloquea la venta a negocios obligados a facturar.**
- **Flujo de entrega:** `main` vacía, CI que nunca ha corrido, Dependabot inactivo, repositorio público y 12 vulnerabilidades altas/críticas en dependencias de producción.
- **Operación:** respaldos sin cifrar en el mismo disco, restauración posible con meseros conectados, servidor ligado a que la app de escritorio siga abierta, HTTP en claro abierto junto a HTTPS.

**Veredicto:** _Solo pruebas controladas_ hoy; con las correcciones de esta rama fusionadas y la Fase 1 del plan (§9) cumplida, puede pasar a _Operación limitada_ (piloto con un cliente no obligado a facturación electrónica o que facture aparte). _Producción_ requiere el proveedor DIAN.

---

## 2. Arquitectura actual

```mermaid
flowchart LR
  subgraph PC["PC servidor (instalador Electron)"]
    E["Electron: ventana caja/KDS<br/>bandeja · impresión · ServerSupervisor"]
    B["Backend NestJS<br/>HTTP 0.0.0.0:3000<br/>HTTPS CA local :3443"]
    P[("PostgreSQL 18 embebido<br/>127.0.0.1")]
    BK["Respaldos pg_dump<br/>DATA_DIR/backups"]
    E -- "spawn ELECTRON_RUN_AS_NODE<br/>KARBON_PARENT_PID" --> B
    E -- "pg_ctl" --> P
    B -- "Prisma / pg" --> P
    B -- "pg_dump / pg_restore" --> BK
  end
  M["PWA meseros (celular)<br/>IndexedDB outbox"] -- "REST + Socket.io<br/>HTTP :3000 o HTTPS :3443" --> B
  K["KDS tablet /app/"] -- "REST + Socket.io" --> B
  E -- "REST + Socket.io (127.0.0.1)" --> B
  B -- "ESC/POS TCP 9100" --> IMP["Impresoras de red"]
  E -- "Impresión del sistema / USB" --> IMP2["Impresora de recibos"]
```

Salas de Socket.io (`apps/backend/src/modules/realtime/rooms.ts`): `user:<id>` siempre; `admin` (`settings:read`), `cashier` (`cash:read`), `waiters` (`orders:create`), `kitchen` (`kitchen:read`). El cliente nunca elige sala. Sobre `{id, occurredAt, data}`.

```mermaid
sequenceDiagram
  participant W as Mesero (PWA)
  participant S as Backend
  participant K as KDS
  participant C as Caja
  W->>S: POST /orders (Idempotency-Key, id cliente)
  W->>S: POST /orders/:id/send
  S-->>K: ticket.created (sala kitchen)
  K->>S: PATCH /orders/:id/status PREPARING→READY
  W->>S: POST /orders/:id/tickets/:t/deliver
  C->>S: POST /orders/:id/payments (caja FOR SHARE → pedido FOR UPDATE)
  Note over S: Al completar: PAID, kardex SALE (receta × cantidad), cliente, mesa
  C->>S: POST /orders/:id/invoices (consecutivo FOR UPDATE)
  C->>S: POST /cash-sessions/:id/close (caja FOR UPDATE, arqueo) → respaldo
```

---

## 3. Evaluación por dominio

**A. Red, tiempo real y sin conexión.** HTTP y HTTPS conviven siempre (`main.ts:43` y `:62-66`); el HTTP en claro sigue abierto aunque la CA esté instalada (H-05). La CA con Name Constraints y el QR están implementados (ADR 0003). El sobre con `id` permite descartar duplicados; `bindResumeSync` reconecta y recarga tras 10 s en segundo plano (`realtime.ts`). Cola offline: solo `createOrder` y `addItems` (H-03); el resto de acciones sin red muestran error y no se encolan. Antes de la corrección, un 401 o un 409 "en curso" marcaban la entrada como **fallida definitiva**, un 5xx no detenía el reenvío (rompía el orden crear→agregar) y las entradas no tenían dueño. 502/503/504 sin cuerpo de error se tratan como "sin red" (correcto).

**B. Autenticación y RBAC.** JWT de 15 min, refresh rotativo con detección de reutilización por familia (`auth.service.ts:75-121`), comparación con tiempo constante usando un hash señuelo. Todos los endpoints de mutación tienen `@RequirePermissions` o `@Public` (barrido automático de controladores). La propiedad del pedido se aplica en `mutate()` (`orders.service.ts:813`) y en unir/separar mesas. Los roles de sistema no se editan (`users.service.ts:141`). Debilidades: sin bloqueo por cuenta (H-06), `GET /auth/pin-users` público, el access token sigue válido hasta 15 min tras desactivar al usuario (el guard no consulta la base; riesgo aceptado y acotado), sockets sin revalidación (H-07).

**C. Caja y cobros.** Una sola caja abierta garantizada por índice parcial único (prueba: dos aperturas simultáneas → 201 + 409). Pago mixto, cambio, saldo exacto con bloqueo del pedido (prueba: dos cobros simultáneos del saldo → 201 + 409). Cobro bloqueado con productos sin enviar (`ORDER_HAS_UNSENT_ITEMS`). Anulación solo con la caja del pago abierta; repone inventario y reabre el pedido. **Fallo crítico H-01** (corregido). Cualquier usuario con `cash:close` cierra la caja abierta por otro (H-09, auditado en `cash.close`).

**D. Pedidos, comandas y KDS.** Bloqueo optimista con `version` + `FOR UPDATE`; transiciones validadas en `order-rules.ts`; no se edita un ítem enviado; unión de mesas con `TABLE_MERGE_NEEDS_CONFIRMATION`; entrega confirmada por el mesero; cronómetros congelados. Cubierto por `operation-flow`, `table-merge`, `business-rules`, `realtime-sync`.

**E. Inventario.** Único punto de escritura `StockService.applyMovement` con bloqueo de fila y orden fijo (evita interbloqueos), costo promedio ponderado, kardex con saldo resultante. La reversión usa los movimientos del kardex del pedido, no la receta actual: cambiar la receta después de vender **no** descuadra la anulación. Productos sin receta o con `trackInventory=false` no mueven stock. El stock puede quedar negativo (H-08): no está documentado como política en `DATABASE.md`.

**F. Facturación y cumplimiento.** Consecutivo con `UPDATE … FOR UPDATE` dentro de la transacción: si falla, se revierte y no deja huecos; rango agotado o vencido → `NUMBERING_RANGE_EXHAUSTED`. Índice único `(prefix, number)`. **Doble emisión simultánea** generaba dos documentos (corregido). La vigencia usa `CURRENT_DATE` de la sesión de Postgres (`catalog-config.service.ts:164-165`), no la zona del negocio. Proveedor electrónico: solo `LocalFiscalProvider`; `ELECTRONIC_INVOICE` no tiene proveedor. Ver §5, F-DIAN.

**G. Base de datos.** `CHECK` de montos no negativos y pagos positivos, claves foráneas, índices parciales (caja abierta única), `deleted_at` y `branch_id` en las tablas principales, migraciones nuevas con `down.sql` probadas por `migrations-reversible.int.test.ts`. `contracts.check.ts` compara enums. Limpieza nocturna de claves de idempotencia (>2 días) y refresh tokens vencidos (>7 días). Falta índice único `invoices(order_id, document_type)` para documentos no anulados (mitigado por código en esta rama; agregado después en la rama `feature/documento-unico-por-pedido`, ADR 0019).

**H. Escritorio y operación.** `contextIsolation`, `sandbox`, `nodeIntegration: false`, `webSecurity`, protocolo `app://karbon` con protección contra path traversal (`main.ts:53-63`), apertura de enlaces externos controlada, instancia única, inicio con Windows opcional. Secretos generados por instalación con `randomBytes` y archivo `0600` (`config.ts:70-73`). Backend reiniciado automáticamente hasta 5 veces por minuto. Pendiente: firma de código (requiere el certificado, ver `DEPLOYMENT.md`). Actualización: con instalador y respaldo automático antes de migrar ([ADR 0025](../adr/0025-actualizaciones-con-instalador.md)). H-10 y H-11 corregidos (KRB-12, KRB-13).

**I. Reportes y localización.** Cortes del día con `AT TIME ZONE` de la configuración (`reports.module.ts:67-101`). Moneda con tabla ISO 4217 explícita. Los reportes de caja salen de pagos `COMPLETED`, por lo que antes de la corrección de H-01 podían discrepar del arqueo guardado.

**J. Calidad y proceso.** 201 unitarias + 97 de integración + e2e, `docs/QA.md` con criterios → evidencia. Faltaban pruebas de concurrencia (H-13): agregadas en esta rama. `npm audit`: 52 vulnerabilidades en total; **solo producción: 1 crítica (`cross-spawn`), 11 altas** (`multer`, `body-parser`, `ws`, `engine.io`, `socket.io-adapter`, `prisma`/`effect`, `source-map-js`), todas con arreglo disponible. CI y Dependabot inactivos (§0).

---

## 4. Hipótesis H-01 a H-13

| ID   | Veredicto                                         | Evidencia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| H-01 | **CONFIRMADA (prueba automática)**                | `requireOpenSession` hacía `findFirst` sin bloqueo (`cash.service.ts:54-61`); `addMovement` y `createExpense` ni siquiera usaban transacción (`:198`, `:232`); `void` leía el estado de la caja sin bloquearla (`payments.service.ts:159-167`). La prueba `concurrency.int.test.ts` (6 rondas de 6 cobros + movimiento + gasto + cierre en paralelo) falló en la primera ronda: `expectedCash` guardado 100.000 vs. 3.327.800 recalculado. Tras la corrección pasa.                                                |
| H-02 | **CONFIRMADA en parte (inspección)**              | La clave se reserva fuera de la transacción de negocio (`idempotency.interceptor.ts:46-66`). Si fallaba guardar la respuesta tras confirmar, `catchError` borraba la clave y el reintento duplicaba. Una clave "en curso" huérfana bloqueaba 2 días y luego se reejecutaba. Es opcional (solo con cabecera). Cobertura: crear pedido, agregar, enviar y cobrar; abrir/cerrar caja, anular pago, emitir factura y unir mesas son **naturalmente** idempotentes por sus reglas; movimientos y gastos **no** lo eran. |
| H-03 | **CONFIRMADA (inspección + prueba unitaria)**     | Solo encola `createOrder`/`addItems` (`outbox.ts:7-9`). Errores de negocio al reenviar quedan "fallidos" para revisión del mesero (correcto); 401/409 en curso también quedaban fallidos (incorrecto).                                                                                                                                                                                                                                                                                                             |
| H-04 | **CONFIRMADA (inspección)**                       | `createLocalSessionStore` guarda access y refresh token en `localStorage` (`session-store.ts:40-79`). Agravante: CSP desactivada (`configure-app.ts:46`). No hay XSS conocido (React escapa), pero un XSS robaría el refresh token. **No se corrigió**: ver §6 y plan.                                                                                                                                                                                                                                             |
| H-05 | **CONFIRMADA (inspección)**                       | HTTP siempre escucha en `HOST=0.0.0.0` (`main.ts:43`), HTTPS se suma (`:62-66`). Decisión del ADR 0003; en WiFi compartida, PIN, claves y tokens viajan en claro por el puerto 3000.                                                                                                                                                                                                                                                                                                                               |
| H-06 | **CONFIRMADA (prueba automática tras corregir)**  | Límite 10/min por IP (`session-metadata.ts:5`), sin bloqueo por cuenta; `pin-users` público. 4 dígitos = 10.000 combinaciones: ~17 h desde un equipo, minutos con varios. Corregido con bloqueo por cuenta; `session-security.int.test.ts` lo prueba.                                                                                                                                                                                                                                                              |
| H-07 | **CONFIRMADA (inspección); corregida con prueba** | `handleConnection` verifica solo al conectar (`realtime.gateway.ts:26-40`); nada desconectaba al vencer o al desactivar.                                                                                                                                                                                                                                                                                                                                                                                           |
| H-08 | **CONFIRMADA, riesgo medio**                      | `applySale` no valida existencias (`stock.service.ts:84-116`): stock negativo permitido. Las alertas de mínimo lo muestran; el costo promedio se reinicia al costo de la siguiente compra cuando el saldo es ≤ 0. No está documentado como política.                                                                                                                                                                                                                                                               |
| H-09 | **CONFIRMADA (inspección), intencional**          | Índice único de caja abierta; `close` no exige ser quien abrió; queda `closedById` y auditoría `cash.close`. Con dos puntos de cobro, ambos comparten cajón lógico: el arqueo no separa efectivo por terminal.                                                                                                                                                                                                                                                                                                     |
| H-10 | **CONFIRMADA (inspección)**                       | `pg_dump` sin cifrar en `DATA_DIR/backups` (mismo disco), retención 30 archivos sumando todos los motivos (`backup.service.ts:17`), sin copia externa ni prueba de restauración automática; `pg_restore --clean` se lanza con clientes conectados (`:78-97`).                                                                                                                                                                                                                                                      |
| H-11 | **CONFIRMADA (inspección)**                       | `watchParent` apaga el backend si muere Electron (`main.ts:76-89`); el supervisor pasa `KARBON_PARENT_PID` (`supervisor.ts:88`). Si Electron se cierra, toda la LAN queda sin servicio hasta reabrir la app. Si el backend cae solo, se reinicia (≤5/min).                                                                                                                                                                                                                                                         |
| H-12 | **CONFIRMADA (Git)**                              | `main` sin código, historial reescrito, PC divergido, commit local que no compilaba (§0).                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H-13 | **CONFIRMADA**                                    | No había pruebas de concurrencia de caja/cobro/factura, de reinicio a mitad de operación, de expiración de sockets ni de restauración. Esta rama agrega concurrencia y seguridad de sesiones; siguen faltando carga, reinicio y restauración.                                                                                                                                                                                                                                                                      |

---

## 5. Hallazgos

Severidad del riesgo **antes** de la corrección. "Corregido" = en la rama `fix/auditoria-integridad`.

### KRB-01 · Pagos, movimientos y gastos fuera del arqueo (H-01) — CRÍTICO — Corregido

- **Dónde:** `apps/backend/src/modules/cash/cash.service.ts:54-61, 196-217, 229-246`; `payments.service.ts:71, 148-167`.
- **Descripción:** el cobro leía la caja abierta sin bloqueo; el cierre la bloqueaba `FOR UPDATE` y calculaba el esperado sin ver pagos aún no confirmados. Un pago confirmado justo después quedaba con `cash_session_id` de una caja `CLOSED`. Movimientos y gastos ni siquiera estaban en transacción. La anulación podía anular un pago ya contado en un arqueo cerrado.
- **Evidencia:** prueba automática `concurrency.int.test.ts` (falló antes, pasa después).
- **Consecuencia:** descuadre de caja silencioso; reporte de caja ≠ arqueo; sospechas sobre el cajero.
- **Solución aplicada:** `requireOpenSession` ahora hace `SELECT … FOR SHARE` dentro de la transacción; movimientos, gastos y borrado de gastos van en transacción; la anulación bloquea primero la caja del pago y luego el pedido (mismo orden que el cobro, sin interbloqueo).

### KRB-02 · Documento duplicado por emisión simultánea — ALTO — Corregido

- **Dónde:** `billing/invoices.service.ts:81-90`.
- **Descripción:** la verificación "ya existe" estaba fuera de la transacción y sin bloqueo; no hay índice único por pedido.
- **Evidencia:** prueba automática (dos `POST /orders/:id/invoices` en paralelo → dos documentos, dos consecutivos).
- **Riesgo:** legal (consecutivos consumidos, dos documentos para una venta), contable.
- **Solución:** `FOR UPDATE` del pedido y nueva verificación dentro de la transacción. Recomendado además: índice único parcial `invoices(order_id, document_type) WHERE status <> 'VOIDED'` (requiere migración).
- **Índice agregado** (rama `feature/documento-unico-por-pedido`): migración `20261216120000_invoice_single_active_document`, que anula con auditoría los duplicados que ya existan. Ver [ADR 0019](../adr/0019-documento-unico-por-pedido.md).

### KRB-03 · Fuerza bruta del PIN (H-06) — ALTO — Corregido

- **Dónde:** `modules/auth/session-metadata.ts:5`, `auth.service.ts:57-62`.
- **Solución:** `LoginAttemptsService`: 5 fallos seguidos bloquean la cuenta 5 min (429 `RATE_LIMITED`), auditoría `auth.locked`, desbloqueo al asignar PIN o clave nuevos. Pruebas: unitaria + `session-security.int.test.ts`.
- **Riesgo residual:** alguien en la red puede bloquear a un mesero a propósito (5 min); el estado vive en memoria y se limpia al reiniciar. `pin-users` sigue público (necesario para la pantalla de PIN).

### KRB-04 · Sockets con token vencido o usuario desactivado (H-07) — ALTO — Corregido

- **Dónde:** `modules/realtime/realtime.gateway.ts:26-40`.
- **Solución:** el socket se desconecta al vencer su access token (el cliente ya renovaba y reconectaba ante `io server disconnect`); al desactivar, borrar, cambiar clave o rol de un usuario, y al editar un rol, se cierran sus sockets (`EventsService.disconnectUsers`). Prueba: `session-security.int.test.ts`.

### KRB-05 · Cola offline en celular compartido y errores pasajeros (H-03, escenario 6) — ALTO — Corregido

- **Dónde:** `packages/client/src/offline/outbox.ts:89-113`, `react/use-outbox.ts`.
- **Descripción:** las entradas no tenían dueño: si otro mesero entraba en el celular, se reenviaban con su sesión; la clave de idempotencia es por usuario, así que un `addItems` que sí llegó la primera vez se duplicaba, y el pedido quedaba a nombre de otro. Un 401 (token vencido), un 409 `IDEMPOTENCY_IN_PROGRESS` o un 429 dejaban el pedido "fallido" para siempre; un 5xx no detenía el reenvío y rompía el orden.
- **Solución:** `userId` en cada entrada; cada mesero ve y reenvía solo lo suyo; 401/429/5xx/en curso detienen el reenvío sin marcar fallo. Pruebas unitarias nuevas (7/7).

### KRB-06 · Idempotencia que podía duplicar (H-02) — MEDIO — Corregido (rama `fix/idempotencia-transaccional`)

- **Dónde:** `common/idempotency/idempotency.interceptor.ts:49-63, 87-92`.
- **Solución:** guardar la respuesta ya no libera la clave si falla; una clave "en curso" de más de 2 min se reclama de forma atómica (antes bloqueaba 2 días); `@Idempotent` en movimientos de caja y gastos, y el escritorio envía clave en esos diálogos.
- **Corrección final:** la operación marca su clave (`committed_at`) dentro de su propia transacción; un reintento de una operación ya confirmada recibe `IDEMPOTENCY_ALREADY_APPLIED` y nunca se repite. Ver [ADR 0022](../adr/0022-idempotencia-transaccional.md).

### KRB-07 · Cumplimiento DIAN: tiquete POS no electrónico — CRÍTICO (legal) — Pendiente

- **Dónde:** `billing/fiscal-provider.ts` (solo `LocalFiscalProvider`), `invoices.service.ts:86`.
- **Descripción:** la Resolución DIAN 000165 de 2023 define el _documento equivalente electrónico tiquete de máquina registradora con sistema POS_, que debe transmitirse a la DIAN para validación (art. 1 num. 14; art. 40), llevar CUDE y código QR (arts. 19–20), y usar numeración autorizada por el servicio de numeración (arts. 42–44). El tiquete POS solo cubre ventas de hasta 5 UVT sin impuestos, y el comprador puede exigir factura (art. 616-1 E.T., par. 2, citado en la resolución). El calendario del art. 23 (modificado por la Res. 0008 de 2024) puso fechas en 2024 (según resúmenes del Normograma: grandes contribuyentes mayo, declarantes junio, demás julio de 2024). **No pude leer el artículo 23 vigente en texto literal ni confirmar si la Res. 202 de 2025 o la compilación de la Res. 227 de 2025 lo cambiaron**: debe validarlo un contador.
- **Consecuencia:** un negocio obligado a facturar que use Karbon no cumpliría; Karbon tampoco controla el tope de 5 UVT por tiquete.
- **Solución:** integrar un proveedor tecnológico autorizado por la DIAN mediante `FiscalProvider` (la arquitectura ya lo prevé), contingencia sin internet (transmisión diferida, art. 37), y validar el tope de 5 UVT para el tiquete no electrónico.

### KRB-08 · Flujo de entrega sin CI, `main` vacía, repo público (H-12) — ALTO — Corregido en parte (falta configuración de GitHub)

- **Evidencia:** §0 (API de GitHub).
- **Solución:** revisar por qué Actions no registra workflows (probable: la rama por defecto `main` no tiene `.github/`), fusionar develop→main con CI en verde, proteger `main` y `develop`, volver privado el repositorio o sacar `Propuesta/` y verificar el historial.
- **Avance:** CI, Desktop y Dependabot activos y en verde (#26, #28); `main` ya tiene develop (#27). **Falta (decisión del dueño del repositorio):** proteger `main` y `develop`, y volver privado el repositorio o sacar `Propuesta/` (propuesta comercial y capturas).

### KRB-09 · Dependencias vulnerables en producción — ALTO — Corregido (#10)

- `npm audit --omit=dev`: 1 crítica, 11 altas, 2 moderadas, todas con arreglo disponible. Dependabot inactivo (§0). Requiere `npm audit fix` / actualizar y volver a correr toda la batería (no se instalaron dependencias en esta auditoría).

### KRB-10 · HTTP en claro junto a HTTPS (H-05) — ALTO — Corregido (rama `feature/solo-https`)

- **Dónde:** `apps/backend/src/main.ts:43, 62-66`; ADR 0003.
- **Solución:** opción "Solo HTTPS" en Configuración → Sistema que, una vez instalada la CA en los equipos, deje el puerto 3000 escuchando solo en `127.0.0.1` (la caja) o redirija a HTTPS.
- **Corrección:** interruptor "Solo conexiones seguras (HTTPS)" en Configuración → Celulares, junto al certificado. Con el modo activo, HTTP solo atiende a este equipo, la descarga de la CA y la salud; las páginas se redirigen a HTTPS, la API responde `HTTPS_REQUIRED` y Socket.io rechaza la conexión. Sin reiniciar el servidor. Ver [ADR 0016](../adr/0016-modo-solo-https.md).

### KRB-11 · Tokens en `localStorage` y CSP desactivada (H-04) — MEDIO — Corregido (rama `fix/csp-y-sesion-segura`; falta probar en iPhone)

- **Dónde:** `packages/client/src/session-store.ts:40-79`, `bootstrap/configure-app.ts:46`.
- **Solución:** activar CSP estricta para la PWA y `/app/` (probar en navegador), y mover el refresh token a cookie `HttpOnly; SameSite=Strict` con protección CSRF. Cambia el flujo de sesión: necesita decisión y prueba en iOS.
- **Corrección:** CSP estricta en el backend y en el renderer de Electron; refresh token en cookie `HttpOnly` para las apps web (cabecera propia como protección CSRF), access token solo en memoria y, en el escritorio, sesión en `sessionStorage`. Probado en navegador; **falta la prueba en iPhone**. Ver [ADR 0024](../adr/0024-sesion-segura-y-csp.md).

### KRB-12 · Respaldos (H-10) — ALTO — Corregido (rama `feature/respaldos-externos`)

- Sin cifrado, mismo disco, retención efectiva de ~15 días (30 archivos entre nocturnos y cierres), restauración con clientes conectados.
- **Solución:** copia a USB/carpeta externa configurable, cifrado con clave de la instalación, retención por tipo, restauración en modo mantenimiento (desconectar sockets, rechazar escrituras) y prueba mensual de restauración.
- **Corrección:** las cinco partes. La clave de cifrado la elige el administrador (decisión del equipo) para poder abrir las copias en un equipo nuevo. Ver [ADR 0017](../adr/0017-respaldos-externos-cifrados.md).

### KRB-13 · Servidor ligado a la app de escritorio (H-11) — MEDIO — Corregido (rama `feature/reinicio-automatico`)

- **Solución:** reabrir automáticamente la app al morir (tarea programada o servicio de Windows) o separar el backend como servicio; mientras tanto, documentar que la app debe quedar en la bandeja y activar "Iniciar con Windows".
- **Corrección:** tarea programada "vigilante" por usuario que reabre Karbon en menos de un minuto y respeta "Salir"; además, el backend ya no se rinde tras 5 caídas, se vigila `/health` (PostgreSQL caído o backend colgado) y un arranque fallido se reintenta. El servicio de Windows queda como mejora futura. Ver [ADR 0018](../adr/0018-reapertura-automatica.md).

### KRB-14 · Stock negativo sin política documentada (H-08) — MEDIO — Corregido (rama `feature/politica-stock-negativo`)

- **Solución:** documentar la política en `DATABASE.md`/`MANUAL.md`, marcar en el kardex las ventas que dejaron saldo negativo y ofrecer en Configuración la opción de bloquear la venta sin existencias.
- **Corrección:** las tres partes; lo disponible descuenta lo que ya piden los pedidos abiertos. Ver [ADR 0021](../adr/0021-politica-stock-negativo.md).

### KRB-15 · Una caja para varios puntos de cobro (H-09) — BAJO — Decisión de diseño

- Funciona para un local con un cajón. Con dos cajeros el arqueo no separa responsabilidades. Recomendado antes de multi-caja: caja por terminal con índice único por terminal.

### KRB-16 · Vigencia del rango con `CURRENT_DATE` de Postgres — BAJO — Corregido (rama `fix/zona-horaria-postgres`)

- `catalog-config.service.ts:164-165`. Si el Postgres embebido no está en `America/Bogota`, el rango vence o empieza a las 7:00 p. m. del día anterior. Usar la fecha del negocio calculada con la zona de la configuración.
- **Corrección:** `takeNextNumber` recibe la fecha del negocio (`businessDate` con la zona de la configuración). Ver [ADR 0020](../adr/0020-base-de-datos-en-utc.md).

### KRB-17 · Puerto de desarrollo en rango reservado por Windows — INFORMATIVO — Corregido (rama `chore/pendientes-salida-produccion`)

- `docker-compose.yml` expone `55432`, dentro de un rango excluido por Hyper-V en este PC. Elegir un puerto fuera de los rangos de `netsh interface ipv4 show excludedportrange protocol=tcp` (por ejemplo `25432`).
- **Corrección:** el PostgreSQL de desarrollo y las pruebas usan `25432` (fuera de los rangos reservados en este PC).

### KRB-18 · Fechas corridas 5 horas con PostgreSQL fuera de UTC — ALTO — Corregido (rama `fix/zona-horaria-postgres`)

- **Encontrado** el 15-12-2026, después de esta auditoría, al correr las pruebas de integración contra un PostgreSQL creado con `initdb` en un PC en Colombia.
- **Descripción:** el adaptador `@prisma/adapter-pg` envía las fechas sin zona horaria y PostgreSQL las interpreta en la zona de la sesión. El PostgreSQL embebido del instalador toma la zona de Windows (`America/Bogota`), así que cada fecha escrita por la app quedaba 5 horas adelantada. CI y Docker no lo mostraban porque corren en UTC.
- **Consecuencia:** en el PC de caja, los reportes del día contaban como de mañana las ventas desde las 7:00 p. m. y las horas de pedidos, caja y auditoría se veían corridas.
- **Corrección:** sesión `TimeZone=UTC` en toda conexión de la app, PostgreSQL embebido con `timezone=UTC` y pruebas de integración con la base en `America/Bogota`. Ver [ADR 0020](../adr/0020-base-de-datos-en-utc.md).

---

## 6. Decisiones de diseño (ADR)

| ADR                                  | Riesgo que asume                                                                         | ¿Mantener?                                                                                                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 0002 Instalador único                | El PC de caja es punto único de falla (H-11)                                             | Sí; agregar reinicio automático y respaldo externo.                                                                                            |
| 0003 CA local + HTTP de respaldo     | Credenciales en claro por HTTP (H-05)                                                    | Sí, pero con modo "solo HTTPS" una vez instalada la CA.                                                                                        |
| 0005 Dinero en unidades menores      | Ninguno relevante; bien aplicado                                                         | Sí.                                                                                                                                            |
| 0006 UUID v7 y multisucursal         | `branch_id` sin uso aún; mínimo                                                          | Sí.                                                                                                                                            |
| 0007 Comandas y cuenta dividida      | Cubierto por pruebas                                                                     | Sí.                                                                                                                                            |
| 0010 Licencias Ed25519 sin conexión  | Reloj del PC manipulable para extender la licencia (no hay referencia de tiempo externa) | Sí; corregido: la licencia usa la fecha más reciente vista y avisa si el reloj se atrasa ([ADR 0023](../adr/0023-licencia-reloj-atrasado.md)). |
| 0011 Servidor embebido supervisado   | `watchParent` apaga la LAN si muere Electron                                             | Sí, con el vigilante de la ADR 0018.                                                                                                           |
| 0012–0015                            | Sin riesgos de integridad encontrados                                                    | Sí.                                                                                                                                            |
| Una caja global (DATABASE.md)        | H-09                                                                                     | Sí para un local; revisar para multi-caja.                                                                                                     |
| Stock negativo permitido (implícito) | Costos y alertas engañosos                                                               | Sí, documentado y configurable (ADR 0021).                                                                                                     |

---

## 7. Matriz de riesgos

| ID     | Problema                           | Dominio | Severidad | Probabilidad                            | Prioridad | Estado             |
| ------ | ---------------------------------- | ------- | --------- | --------------------------------------- | --------- | ------------------ |
| KRB-01 | Pagos fuera del arqueo             | C       | CRÍTICO   | Media (cada cierre con cobros en curso) | P1        | Corregido          |
| KRB-07 | Tiquete POS no electrónico (DIAN)  | F       | CRÍTICO   | Alta                                    | P1        | Pendiente          |
| KRB-02 | Documento duplicado                | F       | ALTO      | Baja                                    | P1        | Corregido          |
| KRB-03 | Fuerza bruta de PIN                | B       | ALTO      | Media                                   | P1        | Corregido          |
| KRB-04 | Sockets sin revalidación           | A/B     | ALTO      | Media                                   | P1        | Corregido          |
| KRB-05 | Cola offline en celular compartido | A       | ALTO      | Media                                   | P1        | Corregido          |
| KRB-08 | Sin CI, `main` vacía, repo público | J       | ALTO      | Alta                                    | P1        | Corregido en parte |
| KRB-09 | Dependencias vulnerables           | J       | ALTO      | Media                                   | P1        | Corregido          |
| KRB-10 | HTTP en claro                      | A       | ALTO      | Media                                   | P2        | Corregido          |
| KRB-12 | Respaldos                          | H       | ALTO      | Media                                   | P2        | Corregido          |
| KRB-06 | Idempotencia                       | A       | MEDIO     | Baja                                    | P2        | Corregido          |
| KRB-11 | Tokens en localStorage, sin CSP    | B       | MEDIO     | Baja                                    | P3        | Corregido          |
| KRB-13 | Servidor atado a Electron          | H       | MEDIO     | Media                                   | P2        | Corregido          |
| KRB-14 | Stock negativo                     | E       | MEDIO     | Alta                                    | P3        | Corregido          |
| KRB-15 | Una caja global                    | C       | BAJO      | Baja                                    | P4        | Diseño             |
| KRB-16 | `CURRENT_DATE` en rangos           | F       | BAJO      | Baja                                    | P4        | Corregido          |
| KRB-17 | Puerto 55432 reservado             | J       | INFO      | —                                       | P4        | Corregido          |
| KRB-18 | Fechas corridas fuera de UTC       | G       | ALTO      | Alta (todo PC de caja en Colombia)      | P1        | Corregido          |

---

## 8. Pruebas

| Prueba                         | Comando                                                                         | Resultado                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Línea base (commit `a8d2c07`)  | `npm run check`                                                                 | Verde: 22 tareas, 201 pruebas unitarias, 1 advertencia de lint                                               |
| Línea base                     | `npm run test:int -w @karbon/backend` (`TEST_DATABASE_URL=…:25432/karbon_test`) | 97/97                                                                                                        |
| Concurrencia antes de corregir | `vitest run --config vitest.config.int.ts test/concurrency.int.test.ts`         | **2 de 4 fallan** (H-01 y doble documento); dos aperturas y doble cobro pasan                                |
| Concurrencia después           | mismo comando                                                                   | 4/4                                                                                                          |
| Seguridad de sesiones          | `test/session-security.int.test.ts`                                             | 2/2                                                                                                          |
| Cola offline                   | `vitest run src/offline` (cliente)                                              | 7/7                                                                                                          |
| Bloqueo de intentos            | `login-attempts.service.test.ts`                                                | 2/2                                                                                                          |
| Verificación final (rama)      | `npm run check` · `test:int` · `test:e2e`                                       | Verde: 207 unitarias (22 tareas, 1 advertencia de lint previa) · 103/103 integración (12 archivos) · 6/6 e2e |
| Dependencias                   | `npm audit --omit=dev`                                                          | 1 crítica, 11 altas, 2 moderadas                                                                             |

**No ejecutadas:** carga (cientos de terminales), reinicio del servidor a mitad de un cobro (escenario 7), restauración con meseros conectados (escenario 16), impresora apagada (15), licencia vencida y reloj manipulado (18), prueba manual en celulares e iPhone, instalador empaquetado. Motivo: requieren hardware, el instalador o pruebas destructivas fuera de `karbon_test`.

### Escenarios de la guía

| #   | Escenario                                  | Soportado                                                        | Cómo se verificó                      |
| --- | ------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------- |
| 1   | Dos aperturas de caja                      | Sí                                                               | Prueba automática                     |
| 2   | Cobro durante el cierre                    | **Sí desde esta rama** (antes no)                                | Prueba automática                     |
| 3   | Dos cobros del mismo pedido                | Sí                                                               | Prueba automática                     |
| 4   | Dos meseros agregan ítems                  | Sí (`ORDER_VERSION_CONFLICT`)                                    | Pruebas existentes + inspección       |
| 5   | Pierde WiFi y la cola reenvía              | Sí, sin duplicar (id cliente + clave)                            | Prueba unitaria                       |
| 6   | Token vencido / otro usuario en el celular | **Sí desde esta rama**                                           | Prueba unitaria                       |
| 7   | Reinicio a mitad de un cobro               | Sí por transacción única; clave huérfana ahora se recupera       | Inspección                            |
| 8   | Sin caja, sin enviar, monto mayor          | Sí (409 / 409 / 409)                                             | Pruebas existentes                    |
| 9   | Modificar pagado / anular con caja cerrada | Bloqueado                                                        | Pruebas existentes + inspección       |
| 10  | Stock negativo y anulación                 | Permitido; la anulación repone desde el kardex                   | Inspección                            |
| 11  | Mesero opera pedido ajeno                  | Rechazado (403)                                                  | Pruebas existentes                    |
| 12  | WAITER/KITCHEN llaman endpoints de caja    | Rechazado por permisos                                           | Barrido de controladores + inspección |
| 13  | Usuario desactivado con la PWA abierta     | REST: hasta 15 min; sockets: **corte inmediato desde esta rama** | Prueba automática                     |
| 14  | Rango agotado en servicio                  | 409 claro; no se puede facturar hasta crear rango                | Inspección                            |
| 15  | Impresora apagada                          | Efecto secundario que no revierte la operación                   | Inspección (no probado)               |
| 16  | Restaurar con meseros conectados           | Permitido, sin protección                                        | Inspección                            |
| 17  | Unir mesas, cobrar parte, separar          | Sí                                                               | `table-merge.int.test.ts`             |
| 18  | Licencia vencida / reloj                   | Atrasar el reloj no alarga la licencia (ADR 0023)                | Integración (`license-clock`)         |

---

## 9. Plan de corrección

**Fase 1 — críticos (antes de cualquier piloto)**

1. Fusionar `fix/auditoria-integridad` (KRB-01 a 06) con CI en verde.
2. Activar CI de verdad (KRB-08): `.github/` en la rama por defecto, proteger `main`/`develop`, decidir visibilidad del repositorio. _Paralelo con 3._
3. Actualizar dependencias de producción vulnerables (KRB-09) y repetir toda la batería.
4. Decisión legal y técnica DIAN (KRB-07): contratar proveedor tecnológico y diseñar la integración. _Puede empezar en paralelo; es el camino crítico para Producción._

**Fase 2 — altos** 5. Modo "solo HTTPS" (KRB-10). 6. Respaldos externos, cifrados y restauración en mantenimiento (KRB-12). 7. Reinicio automático del servidor (KRB-13). 8. Índice único de documento por pedido (**migración**). _5, 6 y 7 en paralelo._

**Fase 3 — medios** 9. CSP + refresh token en cookie (KRB-11, cambia el flujo de sesión). 10. Política de stock negativo (KRB-14; si se agrega la opción de bloqueo: **migración** en `restaurant_settings`). 11. Idempotencia dentro de la transacción (KRB-06).

**Fase 4 — mejoras** 12. Caja por terminal (KRB-15, **migración**). 13. Fecha del negocio en rangos (KRB-16). 14. Pruebas de carga, reinicio, restauración e impresión. 15. Firma de código y actualización automática.

---

## 10. Calificación (0–100)

| Área                       | Nota                    | Justificación                                                                               |
| -------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| Arquitectura               | 82                      | Capas claras, reglas en el servidor, puertos para impresión y facturación.                  |
| Seguridad                  | 58 → 68 con la rama     | Buen RBAC y Electron; HTTP en claro, tokens en localStorage, CSP apagada, deps vulnerables. |
| Red y sin conexión         | 65 → 75                 | Cola con idempotencia y resincronización; fallas de dueño y errores pasajeros (corregidas). |
| Roles                      | 80                      | Permisos en todos los endpoints y propiedad del pedido; bloqueo por cuenta agregado.        |
| Caja                       | 50 → 80                 | Fallo crítico de arqueo (corregido); una caja global.                                       |
| Pedidos y KDS              | 85                      | Bloqueo optimista, transiciones, buena cobertura.                                           |
| Inventario                 | 75                      | Kardex sólido; stock negativo sin política.                                                 |
| Facturación y cumplimiento | 30                      | Numeración correcta, pero sin documento electrónico DIAN.                                   |
| Base de datos              | 80                      | Restricciones, índices parciales, migraciones reversibles.                                  |
| Rendimiento                | 70 (no medido)          | Consultas razonables; sin prueba de carga.                                                  |
| Operación                  | 55                      | Supervisor y respaldos existen; sin copia externa ni reinicio si muere la app; sin firma.   |
| Mantenibilidad             | 80                      | TS estricto, pruebas, ADR; proceso de Git débil.                                            |
| **General**                | **64 → 71 con la rama** |                                                                                             |

## 11. Veredicto

**Solo pruebas controladas** con `develop` actual. Con la rama fusionada y la Fase 1 (puntos 2 y 3) cumplida: **Operación limitada** — piloto acompañado en un negocio que no esté obligado a facturación electrónica o que facture por otro medio, con respaldo manual diario a USB y la app siempre en la bandeja. **Producción** exige el documento equivalente electrónico DIAN (KRB-07), modo solo HTTPS y respaldos externos.

### Fuentes normativas

- [Resolución DIAN 000165 de 2023 — Normograma DIAN](https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0165_2023.htm)
- [Resolución DIAN 0008 de 2024 — Normograma DIAN](https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0008_2024.htm)
- [Documento equivalente electrónico — micrositio DIAN](https://micrositios.dian.gov.co/sistema-de-facturacion-electronica/documento-equivalente-electronico)
