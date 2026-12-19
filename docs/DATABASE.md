# Base de datos

PostgreSQL 18 con Prisma 7. Fuente de verdad del esquema: [`apps/backend/prisma/schema.prisma`](../apps/backend/prisma/schema.prisma). Migraciones versionadas en [`apps/backend/prisma/migrations/`](../apps/backend/prisma/migrations/).

## Convenciones

| Tema            | Convención                                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nombres         | Tablas y columnas en `snake_case` (plural para tablas); modelos Prisma en `PascalCase` con `@@map`/`@map`                                                                                                                                         |
| Identificadores | UUID v7 generados por la aplicación (ordenables por tiempo; permiten crear IDs offline). Consecutivos legibles aparte (`orders.number`)                                                                                                           |
| Dinero          | `DECIMAL(14,2)`. La API lo expone como entero en unidades menores ([ADR 0005](adr/0005-dinero-en-unidades-menores.md))                                                                                                                            |
| Cantidades      | `DECIMAL(14,3)` en la unidad de medida del insumo; costos unitarios `DECIMAL(14,4)`; tarifas `DECIMAL(5,2)` (8.00 = 8 %)                                                                                                                          |
| Fechas          | `TIMESTAMPTZ(3)` en UTC; `DATE` para cumpleaños y vigencias. La app abre cada sesión con `TimeZone=UTC` y calcula "hoy" con la zona de la configuración (`businessDate`), nunca con `CURRENT_DATE` ([ADR 0020](adr/0020-base-de-datos-en-utc.md)) |
| Auditoría       | `created_at` y `updated_at` en todas las tablas mutables; `deleted_at` (borrado lógico) en datos maestros                                                                                                                                         |
| Snapshots       | Las líneas de pedido congelan nombre, precio y tarifa del producto al vender                                                                                                                                                                      |
| Invariantes     | `CHECK` constraints en SQL dentro de la migración (Prisma no los modela) e índices parciales únicos: una caja abierta y un documento vigente por pedido y tipo (ADR 0019)                                                                         |
| Enums           | Tipos `ENUM` nativos de PostgreSQL, idénticos a `@karbon/types` (verificado en compilación)                                                                                                                                                       |

## Diagramas entidad-relación

### Acceso y configuración

```mermaid
erDiagram
  roles ||--o{ users : "asigna"
  users ||--o{ refresh_tokens : "sesiones"
  users ||--o{ audit_logs : "acciones"
  taxes ||--o{ products : "grava"
  restaurant_settings {
    int id PK "siempre 1"
    uuid branch_id UK "identidad de la sucursal"
    varchar name
    business_mode business_mode "RESTAURANT | BAR"
    char currency "ISO 4217"
    bool prices_include_tax
    decimal tip_percent
    json opening_hours
    int kds_warning_minutes
    int kds_critical_minutes
    text license_key "licencia firmada"
    timestamptz setup_completed_at "inicio de la prueba"
  }
  roles {
    uuid id PK
    varchar code UK
    text[] permissions "recurso:acción"
    bool is_system
  }
  users {
    uuid id PK
    uuid role_id FK
    varchar username UK
    varchar password_hash
    varchar pin_hash
    bool is_active
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    uuid family_id "rotación"
    varchar token_hash UK
    timestamptz expires_at
    timestamptz revoked_at
  }
  taxes {
    uuid id PK
    tax_kind kind
    decimal rate
    bool is_default
  }
  printers {
    uuid id PK
    printer_kind kind
    printer_connection connection
    printer_purpose[] purposes
  }
```

### Salón, pedidos y cocina

```mermaid
erDiagram
  areas ||--o{ tables : "contiene"
  tables |o--o{ tables : "unida a"
  tables ||--o{ orders : "atiende"
  tables ||--o{ reservations : "reserva"
  users ||--o{ orders : "mesero"
  customers |o--o{ orders : "consume"
  orders ||--o{ order_items : "incluye"
  orders ||--o{ kitchen_tickets : "envía"
  kitchen_tickets |o--o{ order_items : "agrupa"
  orders |o--o{ orders : "dividido de"
  tables |o--o{ staff_calls : "llamado desde"
  orders |o--o{ staff_calls : "sobre"
  users ||--o{ staff_calls : "llama / responde"
  products ||--o{ order_items : "vendido como"
  tables {
    uuid id PK
    uuid area_id FK
    varchar name
    table_status status
    int pos_x
    int pos_y
    uuid merged_into_id FK
    uuid qr_token UK
  }
  orders {
    uuid id PK
    int number UK "consecutivo #1234"
    order_status status
    uuid table_id FK
    uuid waiter_id FK
    decimal total
    int version "concurrencia optimista"
  }
  order_items {
    uuid id PK
    uuid order_id FK
    uuid ticket_id FK
    order_item_status status
    varchar product_name "snapshot"
    decimal unit_price "snapshot"
    int quantity
    varchar notes "sin cebolla"
    int sort_order
  }
  kitchen_tickets {
    uuid id PK
    uuid order_id FK
    int sequence "ronda"
    kitchen_station station
    kitchen_ticket_status status
    timestamptz started_at
    timestamptz ready_at
    timestamptz delivered_at
    uuid delivered_by_id FK "null = el sistema al cobrar"
  }
```

### Catálogo e inventario

```mermaid
erDiagram
  categories |o--o{ categories : "subcategoría"
  categories ||--o{ products : "agrupa"
  note_options ||--o{ note_option_categories : "aplica a"
  categories ||--o{ note_option_categories : "notas de un toque"
  note_options ||--o{ note_option_products : "propias de"
  products ||--o{ note_option_products : "notas propias"
  products ||--o{ recipes : "receta"
  ingredients ||--o{ recipes : "insumo de"
  ingredients ||--o{ inventory_movements : "kardex"
  suppliers ||--o{ purchases : "vende"
  purchases ||--o{ purchase_items : "incluye"
  ingredients ||--o{ purchase_items : "comprado"
  purchases |o--o{ inventory_movements : "origina"
  orders |o--o{ inventory_movements : "consume"
  products {
    uuid id PK
    uuid category_id FK
    decimal price
    decimal cost "teórico por receta"
    kitchen_station station
    bool track_inventory
    bool is_available
  }
  ingredients {
    uuid id PK
    measure_unit unit
    decimal stock "= último balance_after"
    decimal min_stock "alerta"
    decimal average_cost "promedio ponderado"
  }
  recipes {
    uuid product_id FK
    uuid ingredient_id FK
    decimal quantity "por unidad vendida"
  }
  inventory_movements {
    uuid id PK
    inventory_movement_type type
    decimal quantity "con signo"
    decimal balance_after
    decimal unit_cost
  }
```

### Caja, pagos, clientes y facturación

```mermaid
erDiagram
  cash_sessions ||--o{ payments : "registra"
  cash_sessions ||--o{ cash_movements : "ingresos / retiros"
  cash_sessions |o--o{ expenses : "gastos en efectivo"
  orders ||--o{ payments : "se paga con"
  orders ||--o{ invoices : "se factura en"
  numbering_ranges ||--o{ invoices : "numera"
  customers |o--o{ invoices : "adquiriente"
  suppliers |o--o{ expenses : "proveedor"
  cash_sessions {
    uuid id PK
    cash_session_status status "una sola OPEN"
    decimal opening_amount
    decimal expected_cash
    decimal counted_cash
    decimal difference
  }
  payments {
    uuid id PK
    payment_method method "CASH CARD TRANSFER QR"
    decimal amount
    decimal tendered
    decimal change
    varchar reference
  }
  customers {
    uuid id PK
    varchar phone
    identity_document_type document_type
    date birthday
    int visits_count
    decimal total_spent
  }
  invoices {
    uuid id PK
    fiscal_document_type document_type
    varchar prefix
    int number
    invoice_status status
    varchar provider "local / DIAN"
    varchar fiscal_code "CUFE"
  }
  numbering_ranges {
    uuid id PK
    varchar prefix
    int range_from
    int range_to
    int next_number
    varchar resolution_number
  }
```

## Tablas

| Dominio       | Tabla                    | Propósito                                                                                                                              |
| ------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Acceso        | `roles`                  | Roles RBAC con lista de permisos; los de sistema se sincronizan desde el código                                                        |
|               | `users`                  | Usuarios con contraseña y PIN opcional (hash bcrypt)                                                                                   |
|               | `refresh_tokens`         | Sesiones por dispositivo con rotación y detección de reutilización                                                                     |
|               | `audit_logs`             | Bitácora de acciones sensibles (Configuración → Auditoría, `GET /audit-logs`)                                                          |
| Configuración | `restaurant_settings`    | Fila única: negocio, modo restaurante/bar, moneda, propina, horarios, KDS, licencia                                                    |
|               | `taxes`                  | Tarifas (Impoconsumo 8 %, IVA 19 %, exento)                                                                                            |
|               | `printers`               | Impresoras térmicas/estándar por USB, red o sistema y su propósito                                                                     |
| Salón         | `areas`                  | Zonas del mapa (Salón, Terraza, Barra)                                                                                                 |
|               | `tables`                 | Mesas con posición en el mapa, estado, unión de mesas y token QR                                                                       |
|               | `floor_elements`         | Barra, cocina, baños, entrada, caja y paredes del plano, en la misma grilla que las mesas                                              |
|               | `reservations`           | Reservas por mesa y hora                                                                                                               |
| Catálogo      | `categories`             | Categorías jerárquicas con color para el POS                                                                                           |
|               | `note_options`           | Notas de un toque: texto único, general o no, orden entre generales y activación                                                       |
|               | `note_option_categories` | Categorías a las que aplica cada nota (muchos a muchos), con el orden dentro de cada una                                               |
|               | `note_option_products`   | Notas propias de un producto: reemplazan las de su categoría                                                                           |
|               | `products`               | Productos con precio, costo teórico, estación y disponibilidad                                                                         |
| Inventario    | `ingredients`            | Insumos con stock (puede quedar negativo, ver ADR 0021), mínimo y costo promedio                                                       |
|               | `recipes`                | Líneas de receta producto ↔ insumo                                                                                                     |
|               | `inventory_movements`    | Kardex inmutable: compras, entradas, salidas, mermas, ventas, reversos y ajustes                                                       |
|               | `suppliers`              | Proveedores                                                                                                                            |
|               | `purchases`              | Compras (borrador → recibida)                                                                                                          |
|               | `purchase_items`         | Líneas de compra                                                                                                                       |
| Clientes      | `customers`              | Clientes con historial agregado (visitas, consumo, última visita)                                                                      |
| Pedidos       | `orders`                 | Pedidos con totales, versión y trazabilidad de cancelación/división                                                                    |
|               | `order_items`            | Líneas con snapshot, notas, orden y anulación                                                                                          |
|               | `kitchen_tickets`        | Comandas por ronda y estación para el KDS                                                                                              |
|               | `staff_calls`            | Llamados internos (al mesero elegido, a todos o a caja): quién llamó, a quién, quién lo vio, quién fue, si se escaló y cuándo se cerró |
| Caja          | `cash_sessions`          | Turnos de caja con arqueo                                                                                                              |
|               | `payments`               | Pagos por método (varios por pedido = mixto o cuenta dividida)                                                                         |
|               | `cash_movements`         | Ingresos y retiros de efectivo no asociados a ventas                                                                                   |
|               | `expenses`               | Gastos del negocio (desde caja o no)                                                                                                   |
| Facturación   | `numbering_ranges`       | Rangos de numeración / resoluciones                                                                                                    |
|               | `invoices`               | Documentos emitidos, agnósticos del proveedor fiscal; uno vigente por pedido y tipo                                                    |
| Sistema       | `idempotency_keys`       | Respuestas guardadas por `Idempotency-Key` (cola offline); se limpian a los 2 días                                                     |
|               | `_prisma_migrations`     | Migraciones aplicadas (Prisma o el migrador del instalador, mismo formato)                                                             |

## Índices relevantes

| Consulta frecuente                 | Índice                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| Tablero KDS por estación y estado  | `kitchen_tickets (station, status, created_at)`                                    |
| Pedido activo de una mesa          | `orders (table_id, status)`                                                        |
| Ventas por mesero / por hora       | `orders (waiter_id, created_at)`, `orders (created_at)`                            |
| Producto más vendido               | `order_items (product_id, created_at)`                                             |
| Kardex de un insumo                | `inventory_movements (ingredient_id, created_at)`                                  |
| Arqueo por método de pago          | `payments (cash_session_id, method)`                                               |
| Una sola caja abierta (invariante) | `UNIQUE (status) WHERE status = 'OPEN'` en `cash_sessions`                         |
| Búsqueda rápida de clientes        | `customers (phone)`, `customers (name)`                                            |
| Llamados abiertos por destino      | `staff_calls (status, target)`                                                     |
| Un llamado abierto por motivo      | `UNIQUE (dedupe_key) WHERE status IN ('PENDING', 'ACKNOWLEDGED')` en `staff_calls` |

## Invariantes garantizados por la base de datos

Además de claves foráneas y únicas, la migración inicial agrega `CHECK` constraints; entre ellos:

- `restaurant_settings.id = 1` (fila única) y umbrales KDS coherentes (`warning < critical`).
- Montos no negativos en productos, pedidos, facturas y caja; pagos, gastos y movimientos de caja estrictamente positivos.
- `order_items`: cantidad > 0 y descuento ≤ precio × cantidad.
- `payments`: en efectivo, lo entregado ≥ monto.
- `cash_sessions`: `CLOSED` ⇔ `closed_at` presente.
- `tables`: una mesa no puede unirse a sí misma.
- `kitchen_tickets`: solo una comanda `DELIVERED` registra `delivered_by_id`.
- `orders`: el descuento sobre el total se guarda completo o no se guarda (tipo, valor > 0, motivo y fecha); un porcentaje ≤ 100 y `order_discount_amount ≥ 0`. `restaurant_settings.max_discount_percent` entre 0 y 100.
- `staff_calls`: cada destino con sus motivos; solo el llamado al mesero apunta a una persona; abierto ⇔ sin `closed_at`; `ACKNOWLEDGED` con `acknowledged_at`; `call_count ≥ 1`.
- `note_options`: texto no vacío y único sin distinguir mayúsculas (índice único sobre `lower(label)`). Que una general no tenga categorías ni productos lo garantiza el servicio.
- `staff_calls`: quien la vio implica cuándo (`seen_by_id` ⇒ `seen_at`); solo se escala un llamado al mesero.
- `restaurant_settings.staff_call_escalate_seconds` entre 0 (nunca) y 600.

### Migraciones de datos

Los roles de sistema se crean con el seed, que solo corre en instalaciones nuevas. Cuando una versión agrega permisos, su migración los suma a los roles existentes sin quitar los que ya tenían (p. ej. `20260928202352_waiter_delivery`: `orders:deliver` para todo rol que toma pedidos, `orders:manage_any` para administración y caja, y ambos para la barra si el negocio está en modo bar; `20260928230000_waiter_table_operations`: `tables:operate` para el rol Mesero y `orders:manage_any` para todo rol que cobra, que hasta entonces operaba pedidos de cualquiera). `20260928235000_category_note_options` convierte las notas rápidas que antes estaban fijas en el código en notas generales, según el modo del negocio, para que los meseros no noten el cambio hasta que el administrador las organice por categoría. `20260929155149_order_discount` agrega el descuento sobre el total y el límite `max_discount_percent` (100 por defecto: sin cambio para instalaciones existentes). `20260929144446_staff_calls` da `calls:waiter` a todo rol que prepara o cobra y `calls:cashier` a todo rol que toma pedidos sin cobrar (y ambos al administrador). `20261003120000_note_options_many_to_many` convierte `category_note_options` en `note_options` + `note_option_categories`: la misma nota repetida en varias categorías queda como una sola con todas ellas (activa si lo estaba en alguna), y las que no tenían categoría quedan **generales**, así nada cambia para el mesero hasta que el administrador las organice (Catálogo → Todas las notas → Sugerir asignación). `20261003121000_staff_call_recipient_seen_escalation` agrega "vista", escalamiento y su configuración (apagada: 0).

### Revertir una migración

Prisma no revierte migraciones. Las que cambian datos traen un `down.sql` en su carpeta (desde `20261003120000_note_options_many_to_many`), que el migrador ignora. Para revertir, con un respaldo hecho y la app detenida, se aplican de la más nueva a la más vieja; cada `down.sql` también borra su fila de `_prisma_migrations`, así la siguiente actualización la vuelve a aplicar:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261216150000_license_clock_guard/down.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261216140000_idempotency_committed_at/down.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261216130000_block_sales_without_stock/down.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261216120000_invoice_single_active_document/down.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261003121000_staff_call_recipient_seen_escalation/down.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f apps/backend/prisma/migrations/20261003120000_note_options_many_to_many/down.sql
```

Lo que el modelo anterior no puede representar se indica al inicio de cada `down.sql` (p. ej. las notas propias de productos). `test/migrations-reversible.int.test.ts` y `test/invoice-single-document.int.test.ts` prueban la conversión de datos y la reversión de punta a punta.

## Flujo de trabajo con migraciones

```bash
npm run db:up        # PostgreSQL 18 en Docker (puerto 25432)
npm run db:migrate   # prisma migrate dev: crea y aplica una migración a partir de schema.prisma
npm run db:deploy    # prisma migrate deploy: aplica migraciones pendientes (CI, producción)
npm run db:seed      # seed idempotente
npm run db:reset     # borra la BD de desarrollo, reaplica migraciones y seed
npm run db:studio    # Prisma Studio
```

1. Editar `schema.prisma`.
2. `npm run db:migrate -- --name descripcion_del_cambio` (usar `--create-only` si se necesita agregar SQL a mano, p. ej. un `CHECK`).
3. Si cambió un enum, actualizar `@karbon/types` (la compilación lo exige).
4. Incluir la carpeta de migración en el mismo commit que el cambio de esquema.

En el instalador no hay CLI de Prisma: el backend aplica las mismas carpetas al arrancar con su migrador propio, que registra cada una en `_prisma_migrations` con el mismo checksum ([ADR 0011](adr/0011-servidor-embebido-supervisado.md)).

La CI aplica todas las migraciones sobre un PostgreSQL 18 limpio, verifica que `schema.prisma` no tenga cambios sin migración (`prisma migrate diff --exit-code`) y ejecuta el seed dos veces para comprobar su idempotencia.

## Seed

`src/database/seed/seed.ts` (compilado a `dist/` para producción):

- **Instalador**: no ejecuta el seed de desarrollo. El asistente de primera instalación (`POST /setup`) reutiliza los mismos pasos: roles, configuración, impuestos, numeración, el administrador que elige el cliente y, si lo pide, los datos demo.
- **Siempre**: roles de sistema (permisos desde `DEFAULT_ROLE_PERMISSIONS`), administrador inicial (`SEED_ADMIN_USERNAME`/`SEED_ADMIN_PASSWORD`; obligatoria y robusta en producción), configuración, impuestos colombianos, numeración de tiquetes y las notas generales del modo (si aún no hay ninguna nota).
- **Demo** (`SEED_DEMO_DATA=true`, solo con catálogo vacío): personal de ejemplo con PIN, 15 mesas en 3 áreas, 5 categorías con sus notas de un toque, 11 productos con receta y costo calculado, 18 insumos con inventario inicial registrado en el kardex (uno bajo el mínimo para ver la alerta), un proveedor y un cliente.
