# ADR 0018 — Reapertura automática de Karbon y vigilancia de la salud del servidor

- **Estado:** aceptada (hallazgo KRB-13 de la auditoría del 14-12-2026; complementa la [ADR 0011](0011-servidor-embebido-supervisado.md))

## Contexto

El servidor de toda la red (backend y PostgreSQL) vive dentro de la app de escritorio. Si Electron se cierra (lo cierra el Administrador de tareas, falla el proceso principal, o alguien elige "Salir" sin querer), el backend se apaga porque vigila el PID de su padre, y los celulares, la cocina y las demás terminales quedan sin servicio hasta que alguien vuelva a abrir Karbon en el PC de caja. Además, el backend se rendía tras 5 caídas en un minuto, un backend colgado o una base de datos caída no se detectaban, y un arranque fallido no se reintentaba.

## Opciones

| Opción                                        | Pros                                                                      | Contras                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Tarea programada "vigilante" por usuario**  | Sin permisos de administrador; corre en la sesión que usa la caja; simple | Solo funciona con la sesión de Windows iniciada; revisa cada minuto                                                    |
| Servicio de Windows para backend y PostgreSQL | Funciona sin sesión iniciada                                              | Instalación y actualizaciones con administrador, otra cuenta de servicio, impresión y bandeja aparte: un cambio grande |
| Solo `app.relaunch()` desde la propia app     | Ninguna configuración en Windows                                          | No sirve si el proceso principal muere o lo cierran a la fuerza                                                        |

## Decisión

- **Vigilante:** al abrir, la instalación de Windows crea (o actualiza, si cambió la carpeta de instalación) la tarea `Karbon POS vigilante - <usuario>`. Cada minuto abre `Karbon POS.exe --vigilante` en la sesión del usuario, sin permisos de administrador. La tarea se define en XML para que también corra con el portátil en batería y no tenga límite de tiempo. Mientras el Karbon que abrió siga vivo, Windows no lanza otro (`IgnoreNew`); si Karbon ya estaba abierto, la instancia nueva sale enseguida por la instancia única y no muestra la ventana.
- **"Salir" se respeta:** la bandeja pide confirmación y deja la marca `stoppedByUser` en `escritorio.json` (userData). Un arranque del vigilante con esa marca termina sin hacer nada. Abrir Karbon a mano o con "Iniciar con Windows" borra la marca.
- **Opción visible:** "Reabrir Karbon si se cierra o falla" en Configuración → Sistema y en el menú de la bandeja, activa por defecto. Al desactivarla se borra la tarea.
- **Instalador:** borra las tareas de todos los usuarios al instalar (para que no reabran la versión anterior a mitad de una actualización; la app las crea de nuevo al abrir) y al desinstalar.
- **Dentro de la app:**
  - El backend ya no se rinde: tras 5 reinicios rápidos en un minuto espera un minuto entre intentos.
  - Cada 15 s se consulta `/api/v1/health`. A los 30 s de fallos la bandeja avisa; al minuto se levanta PostgreSQL si se cayó y se reinicia el backend si no responde, y se repite cada minuto mientras siga caído.
  - Un arranque fallido se reintenta cada minuto.
  - Si la ventana de la caja se cae, se recarga.
  - Un error no controlado del proceso principal se registra en `logs/escritorio.log` en lugar de mostrar un diálogo que bloquee la caja.

## Consecuencias

- El tiempo sin servicio tras un cierre inesperado baja a un minuto como máximo, sin que nadie toque el PC.
- Sin sesión de Windows iniciada no hay servidor. En el PC de caja se recomienda el inicio de sesión automático; el servicio de Windows queda como mejora futura.
- Cada minuto, si Karbon ya está abierto por otra vía, Windows lanza una instancia que sale de inmediato: un costo bajo y acotado.
- En desarrollo (`--embedded`) y fuera de Windows no se crea la tarea; la vigilancia de salud sí funciona.
