# ADR 0017 — Respaldos: copia externa cifrada, retención por tipo, restauración en mantenimiento y prueba mensual

- **Estado:** aceptada (hallazgo KRB-12 de la auditoría del 14-12-2026; la clave la elige el administrador por decisión del equipo)

## Contexto

Los respaldos (`pg_dump`) quedaban sin cifrar en `DATA_DIR/backups`, en el mismo disco que la base: si el disco falla se pierden los dos. La retención era de 30 archivos sumando todos los motivos, así que un día con muchos cierres de caja borraba los nocturnos (retención efectiva de ~15 días). `pg_restore --clean` se lanzaba con las terminales conectadas escribiendo, y nadie comprobaba que un respaldo se pudiera restaurar.

## Opciones para la clave de las copias externas

| Opción                                 | Pros                                             | Contras                                                     |
| -------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------- |
| **Clave elegida por el administrador** | La recuerda o la anota; sirve en un equipo nuevo | Si la olvida, las copias externas no se abren               |
| Llave aleatoria generada e impresa     | Más fuerte que una clave elegida                 | Depende de guardar un papel; más difícil de explicar        |
| Clave guardada solo en el equipo       | Cero configuración                               | Si el equipo se daña, las copias externas no sirven de nada |

## Decisión

- **Copia externa cifrada:** el administrador elige una carpeta (USB o disco externo, fuera de `DATA_DIR`) y una clave de al menos 12 caracteres. Cada respaldo se copia cifrado como `<nombre>.dump.kbk`: AES-256-GCM con una clave derivada con scrypt (N=2¹⁶, r=8, p=1). El archivo lleva su propia sal, así que en un equipo nuevo basta la clave. La copia se escribe como `.parcial` y se renombra al terminar, para que una USB retirada a mitad no deje un archivo que parezca válido. Si la carpeta no está, el respaldo local queda igual y el error se muestra en Configuración → Sistema. Se avisa si la carpeta está en el mismo disco que los datos (mismo `stat().dev`).
- El servidor guarda la clave **derivada** en `DATA_DIR/backup-external.json` (0600) para cifrar cada noche sin preguntar. Así se protege la USB perdida o robada, no a quien ya controla este equipo. Las copias locales siguen sin cifrar, como antes.
- **Retención por motivo**, igual en la carpeta local y en la externa: 14 nocturnos más el primero de cada mes durante 12 meses, 31 cierres de caja, 10 manuales y 5 "antes de restaurar".
- **Restauración en modo mantenimiento:** se cierran los sockets y, mientras dura, la API responde 503 `MAINTENANCE_IN_PROGRESS` (con `Retry-After`) y Socket.io rechaza conexiones. Solo `GET /health` y las páginas siguen respondiendo. El respaldo "antes de restaurar" se toma dentro del mantenimiento, para que nadie escriba entre ese respaldo y la restauración.
- **Restaurar una copia externa** (`POST /backups/external/:fileName/restore` con la clave) la descifra en un temporal, la restaura igual que una local y borra el temporal. Una clave equivocada o un archivo alterado dan `BACKUP_PASSWORD_INVALID`.
- **Prueba de restauración:** el día 1 de cada mes a las 05:00, y a pedido (`POST /backups/verify`), el último respaldo se restaura en la base `<base>_verificacion`, se comprueba que tenga tablas y migraciones, y se borra. El resultado queda en `DATA_DIR/backups/verificacion.json` y se muestra en Configuración → Sistema.

## Consecuencias

- Cambiar la clave no vuelve a cifrar las copias ya hechas: esas siguen abriéndose con la clave anterior. La pantalla lo avisa.
- La prueba de restauración necesita que el usuario de la base pueda crear bases (`CREATE DATABASE`). Lo tiene en la instalación de escritorio y en Docker.
- Restaurar sigue reemplazando la base completa. Las terminales pierden la conexión unos segundos y se reconectan solas.
