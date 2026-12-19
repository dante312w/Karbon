# ADR 0024 — Refresh token en cookie HttpOnly, tokens fuera de localStorage y CSP estricta

- **Estado:** aceptada (hallazgo KRB-11 de la auditoría del 14-12-2026)

## Contexto

Las apps guardaban la sesión completa (access y refresh token) en `localStorage`, y el backend servía la PWA, el KDS y la caja web sin Content-Security-Policy. Cualquier inyección de HTML o un script de terceros podía leer el refresh token y mantener la sesión de otra persona hasta 30 días.

## Decisión

- **Apps servidas por el backend (PWA de meseros, KDS y caja web en `/app/`):**
  - Envían la cabecera `X-Karbon-Session: cookie`. El servidor entrega entonces el refresh token solo en una cookie `karbon_rt`: `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth` y `Secure` cuando la conexión es HTTPS. En el cuerpo va `refreshToken: null`.
  - `POST /auth/refresh` y `/auth/logout` aceptan la cookie solo si llega esa cabecera. Otro sitio no puede enviarla sin una verificación CORS, que el servidor no autoriza: esa es la protección CSRF, sumada a `SameSite=Strict`.
  - El access token vive solo en memoria. En `localStorage` queda únicamente el usuario (nombre y permisos), para abrir la app sin red y sincronizar las pestañas. Al abrir, el primer pedido a la API renueva la sesión con la cookie.
- **Escritorio Electron:** su página (`app://karbon`) es de otro origen que la API, así que sigue recibiendo el refresh token en el cuerpo. La sesión se guarda en `sessionStorage`, que se borra al cerrar la app (se vuelve a ingresar con PIN o clave). El access token vive en memoria.
- **Migración:** las sesiones guardadas por versiones anteriores se mueven al abrir. En la web, el token viejo se usa una vez desde memoria para obtener la cookie; en el escritorio pasa a `sessionStorage`. Nada queda en `localStorage`.
- **CSP:**
  - Backend: `default-src 'self'`, solo scripts propios, conexiones a la misma API y su tiempo real, imágenes propias y data URL, `frame-ancestors 'none'`.
  - Estilos en línea permitidos: los usan los avisos y el documento de impresión.
  - Sin `upgrade-insecure-requests`, porque la red local puede trabajar por HTTP.
  - El renderer de Electron recibe una CSP equivalente limitada al servidor de esa ventana.
  - Swagger (solo en desarrollo) queda sin CSP.

## Consecuencias

- Un script inyectado ya no puede llevarse una sesión duradera ni cargar código de otro servidor.
- En el escritorio, cerrar Karbon cierra la sesión.
- Probado en navegador: ingreso con PIN y con clave, recarga (la sesión se recupera con la cookie), cierre de sesión, reportes con gráficos y tiempo real, sin errores de CSP en la consola.
- **Pendiente de prueba en iPhone real**, como pide la auditoría. Las apps de pantalla de inicio de iOS conservan sus cookies, pero hay que confirmarlo antes de pasar a `main`.
