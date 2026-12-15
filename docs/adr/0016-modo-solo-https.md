# ADR 0016 — Modo "solo HTTPS" para la red local

- **Estado:** aceptada (complementa la [ADR 0003](0003-https-ca-local-y-respaldo-http.md); hallazgo KRB-10 de la auditoría del 14-12-2026)

## Contexto

La ADR 0003 deja el puerto HTTP abierto como respaldo para los celulares que aún no instalan la CA local. Una vez instalada en todos, ese respaldo solo sirve para que cualquiera en la WiFi del local lea en claro tokens de sesión, PIN y pedidos. No se puede cerrar HTTP sin más: la caja (Electron) habla con su servidor por `http://127.0.0.1`, y un celular nuevo necesita descargar la CA antes de poder confiar en HTTPS.

## Opciones

| Opción                                                 | Pros                                                                             | Contras                                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Filtro por solicitud según origen y transporte**     | Se activa y desactiva sin reiniciar; la caja sigue igual; la CA sigue disponible | Un middleware más y un filtro en Socket.io                                       |
| Escuchar HTTP solo en `127.0.0.1`                      | Nada de la red llega al puerto HTTP                                              | Exige reiniciar el servidor; un celular nuevo no podría descargar la CA          |
| Quitar HTTP y que la caja use HTTPS con su propio cert | Un solo transporte                                                               | Electron debe confiar en la CA local; cambia el arranque y la supervisión (0011) |

## Decisión

- Interruptor **"Solo conexiones seguras (HTTPS)"** en Configuración → Celulares (`PUT /system/https-only`, permiso `settings:write`, auditado). Solo se puede activar si el servidor atiende HTTPS. Se guarda en `DATA_DIR/tls/https-only.json`, junto a los certificados, porque depende de este equipo y no del negocio.
- Con el modo activo, una solicitud **HTTP en claro desde otra IP** de la red:
  - a una página (`GET`/`HEAD` fuera de `/api/`) se redirige con **302** a la misma ruta por HTTPS, usando la IP local por la que llegó (no la cabecera `Host`). 302 y no 301 para que desactivar el modo no deje redirecciones guardadas en los navegadores;
  - a la API responde **403** con el código `HTTPS_REQUIRED` y un mensaje que explica qué hacer;
  - a Socket.io (sondeo o WebSocket) se rechaza en el `allowRequest` del adaptador, porque Socket.io atiende sus rutas antes que los middlewares de Express.
- Siguen por HTTP: este mismo equipo (`127.0.0.1`, `::1`), `GET /system/ca.crt` (un celular nuevo aún no confía en la CA) y `GET /health`.
- Si HTTPS se deshabilita después (`HTTPS_PORT=0`), el modo deja de aplicar: nadie queda sin acceso.

## Consecuencias

- El modo se decide en memoria en cada solicitud, sin E/S; activarlo no requiere reiniciar.
- Un segundo equipo con Karbon que apunte a este servidor por `KARBON_SERVER_URL=http://…` deja de conectarse con el modo activo: debe usar la dirección `https://` y tener la CA instalada en Windows.
- La PWA instalada desde `http://` recibe `HTTPS_REQUIRED` y debe abrirse de nuevo desde la dirección `https://` del QR.
