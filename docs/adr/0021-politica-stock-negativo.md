# ADR 0021 — Política de stock negativo: se permite por defecto, se marca y se puede bloquear

- **Estado:** aceptada (hallazgo KRB-14 de la auditoría del 14-12-2026)

## Contexto

El inventario se descuenta según las recetas cuando un pedido queda pagado. Si un insumo no alcanza, el saldo queda en negativo sin aviso. En un restaurante eso es normal: llegó mercancía que aún no se registró, o el conteo está desactualizado, y no se puede dejar de cobrar algo que ya se sirvió. Pero sin una política explícita, el costo promedio y las alertas de ese insumo quedan engañosos y nadie se entera.

## Decisión

- **Por defecto se permite vender** sin existencias. El kardex conserva el saldo negativo y la pantalla de movimientos marca esas ventas con "Vendido sin existencias", para que el encargado registre la compra o un ajuste por conteo.
- **Opción "No vender productos sin inventario suficiente"** en Configuración → Negocio (`restaurant_settings.block_sales_without_stock`, apagada por defecto). Con ella, agregar un producto a un pedido, o subir su cantidad, se rechaza con `409 INSUFFICIENT_STOCK` ("No alcanza el inventario: Limón (faltan 1)") si algún insumo de su receta no alcanza.
- **Lo disponible** es el saldo menos lo que ya piden los pedidos abiertos (`OPEN` y `BILL_REQUESTED`), porque el inventario se descuenta al cobrar. Los insumos se bloquean en orden fijo (`FOR UPDATE`) para que dos meseros no vendan la misma última unidad.
- **El cobro nunca se bloquea:** lo ya servido se cobra aunque el inventario haya cambiado entre tanto. Bajar cantidades o anular siempre se permite.
- Solo cuentan los productos con "Controlar inventario" y los insumos activos.

## Consecuencias

- El negocio elige entre flexibilidad (por defecto) y control estricto, y en ambos casos ve dónde el inventario no cuadra.
- Con la opción activa, un conteo desactualizado puede impedir vender. La solución es el ajuste por conteo en Inventario.
