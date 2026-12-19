# Registro de decisiones de arquitectura (ADR)

Cada decisión con más de una opción razonable se documenta aquí: contexto, opciones, decisión y consecuencias. Un ADR aceptado no se edita; si la decisión cambia se crea uno nuevo que lo reemplaza.

| #                                                 | Decisión                                                                            | Estado                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------- |
| [0001](0001-monorepo-npm-workspaces-turborepo.md) | Monorepo con npm workspaces + Turborepo                                             | Aceptada                          |
| [0002](0002-despliegue-instalador-unico.md)       | Despliegue como instalador único (Electron + backend + PostgreSQL embebido)         | Aceptada                          |
| [0003](0003-https-ca-local-y-respaldo-http.md)    | HTTPS con CA local y modo HTTP de respaldo para la PWA                              | Aceptada                          |
| [0004](0004-kds-modulo-web-del-escritorio.md)     | KDS como módulo del renderer de escritorio, servible por web                        | Aceptada                          |
| [0005](0005-dinero-en-unidades-menores.md)        | Dinero: DECIMAL en BD, enteros en unidades menores en la API                        | Aceptada                          |
| [0006](0006-uuid-v7-y-multisucursal.md)           | UUID v7 y "un servidor = una sucursal" para la futura sincronización                | Aceptada                          |
| [0007](0007-comandas-y-cuenta-dividida.md)        | Comandas (kitchen tickets) y cuenta dividida con pagos múltiples                    | Aceptada                          |
| [0008](0008-toolchain-typescript-6-esm.md)        | Toolchain: TypeScript 6, backend ESM, Vite 8 + tsdown en Electron                   | Aceptada                          |
| [0009](0009-modo-bar.md)                          | Modo bar como configuración (`businessMode`), no como otra aplicación               | Aceptada                          |
| [0010](0010-licencias-firmadas-sin-conexion.md)   | Licencias firmadas (Ed25519) que se validan sin conexión                            | Aceptada                          |
| [0011](0011-servidor-embebido-supervisado.md)     | Servidor embebido: migrador propio y supervisión desde Electron                     | Aceptada                          |
| [0012](0012-entrega-confirmada-por-el-mesero.md)  | La entrega la confirma el mesero; propiedad del pedido (`manage_any`)               | Aceptada                          |
| [0013](0013-llamados-internos-persistidos.md)     | Llamados internos (mesero ↔ caja/cocina) guardados en la base                       | Aceptada (destinatario: ver 0014) |
| [0014](0014-llamado-a-un-mesero-elegido.md)       | Llamado a un mesero elegido, con "vista" y escalamiento                             | Aceptada                          |
| [0015](0015-notas-de-un-toque-muchos-a-muchos.md) | Notas de un toque muchas a muchas con categorías; excepciones por producto          | Aceptada                          |
| [0016](0016-modo-solo-https.md)                   | Modo "solo HTTPS": la red local deja de usar HTTP en claro                          | Aceptada                          |
| [0017](0017-respaldos-externos-cifrados.md)       | Respaldos: copia externa cifrada, retención por tipo, restauración en mantenimiento | Aceptada                          |
| [0018](0018-reapertura-automatica.md)             | Reapertura automática de Karbon y vigilancia de la salud del servidor               | Aceptada                          |
| [0021](0021-politica-stock-negativo.md)           | Política de stock negativo: se permite por defecto, se marca y se puede bloquear    | Aceptada                          |
| #                                                 | Decisión                                                                                        | Estado                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------- |
| [0001](0001-monorepo-npm-workspaces-turborepo.md) | Monorepo con npm workspaces + Turborepo                                                         | Aceptada                          |
| [0002](0002-despliegue-instalador-unico.md)       | Despliegue como instalador único (Electron + backend + PostgreSQL embebido)                     | Aceptada                          |
| [0003](0003-https-ca-local-y-respaldo-http.md)    | HTTPS con CA local y modo HTTP de respaldo para la PWA                                          | Aceptada                          |
| [0004](0004-kds-modulo-web-del-escritorio.md)     | KDS como módulo del renderer de escritorio, servible por web                                    | Aceptada                          |
| [0005](0005-dinero-en-unidades-menores.md)        | Dinero: DECIMAL en BD, enteros en unidades menores en la API                                    | Aceptada                          |
| [0006](0006-uuid-v7-y-multisucursal.md)           | UUID v7 y "un servidor = una sucursal" para la futura sincronización                            | Aceptada                          |
| [0007](0007-comandas-y-cuenta-dividida.md)        | Comandas (kitchen tickets) y cuenta dividida con pagos múltiples                                | Aceptada                          |
| [0008](0008-toolchain-typescript-6-esm.md)        | Toolchain: TypeScript 6, backend ESM, Vite 8 + tsdown en Electron                               | Aceptada                          |
| [0009](0009-modo-bar.md)                          | Modo bar como configuración (`businessMode`), no como otra aplicación                           | Aceptada                          |
| [0010](0010-licencias-firmadas-sin-conexion.md)   | Licencias firmadas (Ed25519) que se validan sin conexión                                        | Aceptada                          |
| [0011](0011-servidor-embebido-supervisado.md)     | Servidor embebido: migrador propio y supervisión desde Electron                                 | Aceptada                          |
| [0012](0012-entrega-confirmada-por-el-mesero.md)  | La entrega la confirma el mesero; propiedad del pedido (`manage_any`)                           | Aceptada                          |
| [0013](0013-llamados-internos-persistidos.md)     | Llamados internos (mesero ↔ caja/cocina) guardados en la base                                   | Aceptada (destinatario: ver 0014) |
| [0014](0014-llamado-a-un-mesero-elegido.md)       | Llamado a un mesero elegido, con "vista" y escalamiento                                         | Aceptada                          |
| [0015](0015-notas-de-un-toque-muchos-a-muchos.md) | Notas de un toque muchas a muchas con categorías; excepciones por producto                      | Aceptada                          |
| [0016](0016-modo-solo-https.md)                   | Modo "solo HTTPS": la red local deja de usar HTTP en claro                                      | Aceptada                          |
| [0017](0017-respaldos-externos-cifrados.md)       | Respaldos: copia externa cifrada, retención por tipo, restauración en mantenimiento             | Aceptada                          |
| [0018](0018-reapertura-automatica.md)             | Reapertura automática de Karbon y vigilancia de la salud del servidor                           | Aceptada                          |
| [0019](0019-documento-unico-por-pedido.md)        | Un solo documento vigente por pedido, garantizado por la base de datos                          | Aceptada                          |
| [0020](0020-base-de-datos-en-utc.md)              | La aplicación trabaja con PostgreSQL en UTC; fechas del negocio con la zona de la configuración | Aceptada                          |
