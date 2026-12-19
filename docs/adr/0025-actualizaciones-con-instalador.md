# ADR 0025 — Actualizaciones con instalador y respaldo automático antes de migrar

- **Estado:** aceptada (pendientes de distribución de la auditoría del 14-12-2026)

## Contexto

El servidor del restaurante suele no tener internet y atiende en vivo: una actualización automática a mitad del servicio podría reiniciar la caja con mesas abiertas. Además, una versión nueva trae migraciones, y algunas corrigen datos (por ejemplo, la que anula documentos duplicados, ADR 0019). Sin firma de código, una descarga automática tampoco pasaría SmartScreen.

## Decisión

- **Por ahora no hay actualización automática.** Se actualiza instalando la versión nueva encima, fuera del horario de servicio. Los datos (`%APPDATA%\Karbon POS`) se conservan y las migraciones se aplican al arrancar.
- **Respaldo antes de actualizar:** si una base ya migrada tiene migraciones pendientes, el servidor hace un `pg_dump` con motivo "Antes de actualizar" antes de aplicarlas. Se guardan los últimos 5 y se restauran desde Configuración → Sistema, como cualquier respaldo. En una instalación nueva no se hace.
- Si ese respaldo falla, se registra el error y la actualización sigue. Cada migración es una transacción, así que nunca queda a medias, y no se deja al negocio sin servidor.
- **electron-updater queda para después de la firma de código.** Cuando llegue, tendrá que preguntar antes de instalar y nunca reiniciar con la caja abierta.

## Consecuencias

- Cada actualización deja un punto de retorno sin que nadie lo pida.
- Actualizar sigue siendo una tarea de soporte o del administrador.
