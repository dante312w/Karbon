# Manual de uso de Karbon POS

Guía para instalar Karbon en el negocio y operarlo en el día a día. Está pensada para el administrador del restaurante o bar, no para programadores.

## 1. Lo que necesitas

- **Un PC con Windows 10 u 11** que será el servidor (idealmente el de la caja). 4 GB de RAM o más.
- **Router WiFi** al que se conectan el PC, los celulares de los meseros y la tablet de cocina/barra. No hace falta internet.
- **Celulares** para los meseros: Android con Chrome, o iPhone/iPad con Safari (iOS 16.4 o superior).
- Opcional: impresora térmica de 80 mm (por red o USB) y una tablet o TV para la cocina o la barra.

> Consejo: pide a quien administra el router que **reserve la IP del PC servidor** (DHCP estático). Así la dirección que usan los celulares no cambia.

## 2. Instalación en el PC servidor

1. Ejecuta `Karbon-POS-Setup-<versión>.exe` y sigue los pasos. El instalador crea el acceso directo y permite que los celulares de la red privada lleguen al servidor (regla del firewall de Windows).
2. Abre **Karbon POS**. La primera vez prepara la base de datos (unos segundos) y muestra el **asistente**:
   - Nombre del negocio y tipo: **Restaurante** o **Bar** (en modo bar la aplicación habla de "Barra" en lugar de "Cocina").
   - Moneda.
   - Usuario y clave del **administrador**. Guárdalos: no hay claves por defecto.
   - Opcional: cargar datos de demostración para practicar.
3. Karbon queda en la **bandeja del sistema** (junto al reloj). Cerrar la ventana **no apaga** el servidor: los celulares siguen trabajando. Para apagar del todo: clic derecho en el ícono → **Salir** (pide confirmación).
4. Recomendado: activa **Iniciar con Windows** (menú de la bandeja o Configuración → Sistema) para que el servidor arranque solo al encender el PC.
5. **Reabrir Karbon si se cierra o falla** viene activado: si Karbon se cierra sin querer o falla, Windows lo vuelve a abrir en menos de un minuto, sin mostrar la ventana. Si eliges **Salir** en la bandeja, no se reabre hasta que lo abras tú. Funciona con la sesión de Windows iniciada: en el PC de caja conviene que Windows inicie sesión solo al encender.

## 3. Configurar el negocio

Todo está en **Configuración** (solo administradores):

| Pestaña     | Qué se hace                                                                              |
| ----------- | ---------------------------------------------------------------------------------------- |
| Negocio     | Datos del tiquete, logo, moneda, propina sugerida, modo restaurante/bar, tiempos del KDS |
| Salón       | El plano de cada área: arrastra mesas, barra, cocina, baños, entrada y caja a su lugar   |
| Usuarios    | Personal con usuario, clave y **PIN** de 4 dígitos; roles y permisos                     |
| Impuestos   | Impoconsumo, IVA, exento; si los precios ya incluyen impuestos                           |
| Impresoras  | Impresoras térmicas por red (IP) o de Windows, y para qué se usa cada una                |
| Facturación | Numeración autorizada de tiquetes/facturas                                               |
| Celulares   | Código QR para conectar celulares y el tablero de cocina/barra                           |
| Sistema     | Versión, licencia, respaldos e inicio con Windows                                        |
| Auditoría   | Quién anuló, descontó, cerró caja o cambió permisos, y cuándo                            |

Después carga el **Catálogo** (categorías, productos, precios, imágenes y estación: cocina o barra) y, si vas a controlar inventario, los **insumos** y la **receta** de cada producto.

**Notas de un toque:** son las que el mesero marca con un toque al pedir ("Sin cebolla", "Término medio", "Sin hielo"). Al pedir un producto solo aparecen las de su categoría (y las de sus categorías madre) más las **generales**; la nota escrita a mano siempre está disponible. En el Catálogo:

- **Asignar notas** (con una categoría elegida): marca qué notas le aplican y ordénalas. Toca una de **Otras notas** para agregarla o la ✕ para quitarla; también puedes crear una nueva para esa categoría. Con **Todas** elegido editas las generales (úsalas solo para lo que aplica a todo, como "Para llevar").
- **Todas las notas:** cada nota con su texto, si está activa y a qué aplica. **Categorías** abre su editor: una nota puede aplicar a varias categorías o ser general. Las que dicen "Sin asignar" no se ofrecen en ningún producto.
- **Sugerir asignación** propone, según el nombre de cada categoría, a dónde llevar las notas que quedaron como generales ("Sin hielo" → Bebidas, "Término medio" → Carnes). Desmarca lo que no aplique y toca **Aplicar**; nada cambia antes de confirmar.
- **Notas propias de un producto** (pestaña **Notas** del producto): para excepciones. Si eliges notas ahí, el mesero ve solo esas (y las generales) en lugar de las de la categoría; la vista previa muestra lo que verá.

Puedes renombrarlas, apagarlas por un tiempo o eliminarlas; los pedidos ya tomados no cambian. Una categoría se puede eliminar desde su edición cuando ya no tiene productos.

## 4. Conectar los celulares de los meseros

En el PC abre **Configuración → Celulares**. Con cada celular (conectado a la misma WiFi):

1. **Instala el certificado del local** (una sola vez): en la sección "Conexión segura (HTTPS)" escanea el QR del certificado, descárgalo e instálalo. Android: Ajustes → Seguridad → Instalar certificado CA. iPhone: Ajustes → Perfil descargado → Instalar, y actívalo en Información → Confianza de certificados.
2. **Abre la app**: escanea el QR con la dirección del servidor (por ejemplo `https://192.168.1.10:3443`) y ábrelo en Chrome (Android) o Safari (iPhone/iPad).
3. **Instálala**:
   - Android, en Chrome: menú ⋮ → **Instalar aplicación** (o "Agregar a pantalla principal").
   - iPhone/iPad, en Safari: botón **Compartir** → **Agregar a inicio**. Se abre a pantalla completa, con la barra de estado sobre la franja de color de Karbon, y funciona en vertical y horizontal.
4. Cada mesero entra tocando su nombre y escribiendo su **PIN**.
5. En iPhone, **toca la pantalla una vez** al empezar el turno: iOS no deja sonar avisos hasta el primer toque. Desde ahí suenan los "listo para recoger" y los llamados (el iPhone no vibra desde una página web; Android sí).

Cuando **todos** los celulares y tablets tengan el certificado instalado, activa **Solo conexiones seguras (HTTPS)** en la misma pantalla. Así nadie conectado a la WiFi del local puede leer los pedidos ni las sesiones. Esta caja sigue funcionando igual, y un celular nuevo puede descargar el certificado con el mismo QR; mientras no lo instale, no podrá entrar. Si un celular deja de conectarse, revisa que abra la dirección `https://` y no una guardada con `http://`.

Sin el certificado la app funciona igual en modo básico (HTTP); solo que si se corta la WiFi hay que esperar a que vuelva para recargarla.

Al bloquear el celular o cambiar de app, iOS pausa Karbon. Al volver, la app se reconecta sola y recarga mesas, pedidos y llamados en un instante; si la WiFi cambió, lo hace apenas vuelve la red. Los pedidos tomados sin conexión quedan en cola y se envían solos.

## 5. Tablero de cocina o barra (KDS)

- En el PC: menú **Cocina** (o **Barra**).
- En una tablet o TV: abre la dirección que muestra **Configuración → Celulares → Tablero** (termina en `/app/#/kds`) e ingresa con el usuario de cocina/barra.
- Las comandas llegan solas con sonido. Toca **Preparar** → **Listo**: el mesero recibe el aviso en su celular.
- **La entrega la confirma el mesero**: al llevar el plato a la mesa toca **Entregado en la mesa** en su celular, y la comanda sale de la columna Listo. Mientras tanto la tarjeta muestra cuánto lleva **por recoger**. En modo bar, el barman también puede marcar **Entregado** desde el tablero. Si nadie lo confirma, se da por entregado al cobrar la cuenta.
- Los colores indican el tiempo de espera (verde, amarillo, rojo; los minutos se configuran en Negocio).
- En **Ver entregados recientes** cada comanda muestra su **tiempo total** (fijo, ya no cuenta), cuánto tardó en prepararse y en recogerse, y quién la entregó.
- Si se acaba un producto, márcalo como **agotado** desde el tablero: los meseros dejan de verlo disponible.

## 6. Operación diaria

### Abrir caja

**Caja → Abrir caja** con la base de efectivo. Sin caja abierta se pueden tomar pedidos, pero no cobrar.

### Tomar un pedido

- **Mesero (celular):** Mesas → toca la mesa → agrega productos (con las notas de un toque de su categoría, como "sin cebolla" en hamburguesas o "sin hielo" en bebidas, más texto libre) → **Enviar a cocina/barra**. Si la señal se cae, el pedido queda en cola y se envía solo al volver.
  - Arriba de las mesas, los contadores **Para recoger**, **Preparando**, **Cuenta** y **Libres** filtran el salón con un toque.
  - Cada mesa con algo en cocina muestra cuánto lleva y si va **A tiempo**, **Demorado** o **Crítico** (los minutos son los del tablero de cocina).
  - En **Mis pedidos** aparece primero lo listo para llevar; **Entregado en la mesa** lo confirma todo de una vez.
  - En el pedido, el botón **⋮** abre las acciones: detalles (personas y notas), **mover** a otra mesa libre, **unir mesas** (las cuentas de la otra mesa pasan a esta, cada una por separado), **separar**, **dividir cuenta** y, con permiso, **cancelar**.
  - Toca un producto **sin enviar** para cambiar la cantidad o la nota, o quitarlo. Uno ya enviado solo se anula con motivo (con permiso; si no, pídelo a caja).
  - Cada mesero opera **sus** pedidos: los de otro compañero se ven con un candado. Caja y administración pueden operar todos.
  - Una mesa **Pagada** se marca libre desde el celular al tocarla.
- **Caja (PC):** Mesas → mesa → agregar productos, o **Pedido sin mesa** para llevar o domicilio.
- Se puede agregar más rondas, cambiar cantidades, anular ítems (con motivo), mover el pedido a otra mesa, unir mesas o **dividir la cuenta**.

### Cobrar

1. El mesero toca **Pedir cuenta** (la mesa pasa a "esperando cuenta") o la caja abre el pedido directamente.
2. **Descuento** (opcional, con permiso): en el pedido, **Descuento** → porcentaje o valor fijo, y el motivo ("Cortesía", "Cliente frecuente"…). Antes de aplicarlo se ve el total con descuento. Queda registrado quién lo aplicó y se puede quitar. El administrador fija el **descuento máximo** en Configuración → Negocio (100 = sin límite).
3. **Cobrar**: elige efectivo (calcula el cambio), tarjeta, transferencia o QR. Para pagos mixtos, registra varios pagos hasta completar el total. Si quedan productos sin enviar a cocina, el botón dice **Enviar y cobrar**: primero los envía y luego abre el cobro. Con pagos parciales ya registrados no se puede anular ni quitar un producto si el total quedaría por debajo de lo pagado; primero se anula un pago.
4. Imprime el **tiquete** o la **factura** (térmica, A4 o PDF). La mesa queda libre y el inventario se descuenta según las recetas.

### Durante el turno

- **Llamados entre áreas:**
  - **Cocina o barra → mesero:** en la comanda, **Llamar mesero** le suena al mesero de ese pedido. Tocar **Insistir** vuelve a sonar.
  - **Caja → mesero:** desde el pedido o la mesa, **Llamar mesero**: elige **a quién** (viene marcado el mesero de la mesa; el punto verde indica que tiene la app abierta) o **Todos los meseros**, y el motivo ("La mesa necesita atención" o "Que venga un momento"). En **Llamados** (arriba a la derecha) también se llama a un mesero o a todos, y se ve el estado de cada llamado: **Enviada**, **Vista por Laura**, **Va Laura** o atendido. Al mesero elegido le suena solo a él; los demás no lo ven.
  - **Si nadie responde:** en Configuración → Negocio, **Llamado sin respuesta (s)** hace que, pasado ese tiempo, el llamado pase a todos los meseros (0 = nunca, viene apagado).
  - **Mesero → caja:** en el celular, el botón de la campanilla (arriba) o **⋮ → Llamar a caja** dentro del pedido ("Necesito cobrar", "Ayuda con una cuenta", "Un cliente necesita a caja").
  - Quien recibe el llamado lo ve arriba de la pantalla con sonido y vibración: **Voy** avisa a los demás que ya va alguien y **Atendido** lo cierra. Quien llamó ve "Va Laura" y puede retirarlo con **Ya no hace falta**.
  - Los "necesito cobrar" se cierran solos al cobrar la cuenta, y al cerrar la caja se cancelan los que quedaron abiertos.
- **Ingresos / retiros** de efectivo y **gastos** desde Caja.
- **Inventario**: registra compras (actualizan el costo promedio), entradas, salidas, mermas y ajustes por conteo. Las alertas avisan qué insumos están bajo el mínimo.
- **Vender sin inventario**: por defecto Karbon deja vender aunque un insumo no alcance (por ejemplo, si llegó mercancía que aún no registraste). En **Inventario → Movimientos** esas ventas aparecen como **Vendido sin existencias**: registra la compra o un ajuste por conteo para corregir el saldo. Si prefieres que no se pueda pedir lo que no hay, activa **No vender productos sin inventario suficiente** en **Configuración → Negocio**; los pedidos abiertos ya cuentan como reservados.

### Cerrar caja

**Caja → Cerrar caja**: cuenta el efectivo y escríbelo. Karbon calcula lo esperado, muestra la diferencia y guarda el informe del turno. Al cerrar se hace un **respaldo automático**.

## 7. Reportes

**Reportes** muestra ventas, utilidad, pedidos, ticket promedio, horas pico, ventas por mesero, productos más vendidos y métodos de pago, por día, semana, mes o rango. Se pueden exportar a CSV (Excel).

## 8. Respaldos

- Automáticos: todos los días a las 3:00 a. m. (con el PC encendido) y cada vez que se cierra caja. Se guardan los últimos 14 nocturnos, el primero de cada mes durante un año, 31 cierres de caja y 10 manuales.
- Manual: **Configuración → Sistema → Respaldar ahora**.
- **Al actualizar Karbon:** si la versión nueva cambia la base de datos, antes se guarda solo un respaldo **Antes de actualizar** (se conservan los últimos 5). Actualiza fuera del horario de servicio.
- **Copia en una USB (recomendado):** en **Configuración → Sistema → Copia externa cifrada**, elige la carpeta de una USB o disco externo y escribe una **clave de respaldos** de al menos 12 caracteres. **Anótala en un lugar seguro**: sin ella las copias no se pueden abrir. Desde ese momento cada respaldo se copia cifrado a esa carpeta. Si la USB no está conectada, el respaldo se hace igual en el PC y la pantalla avisa que no se pudo copiar.
- **Prueba de restauración:** cada mes Karbon comprueba solo que el último respaldo se puede restaurar, sin tocar tus datos. El resultado aparece en la misma pantalla; con **Probar ahora** lo repites cuando quieras.
- Restaurar: en la lista, **Restaurar** sobre el respaldo deseado. Antes se guarda una copia del estado actual y, durante unos segundos, las demás terminales quedan en pausa y luego se reconectan solas.
- **Si el PC se daña:** instala Karbon en el equipo nuevo, conecta la USB, configura la copia externa con esa carpeta y la **misma clave**, y pulsa **Restaurar** sobre la copia que quieras recuperar.

## 9. Licencia

Karbon incluye **30 días de prueba**. Para activar la licencia: **Configuración → Sistema → Licencia**, copia el **código de instalación** y envíalo a tu proveedor; pega la clave que te entreguen y pulsa **Activar**. Si la licencia vence, puedes seguir cobrando y cerrando caja, pero no abrir pedidos nuevos hasta renovarla. Cambiar la fecha del PC no alarga la prueba ni la licencia: Karbon recuerda la fecha más reciente que vio.

## 10. Problemas frecuentes

| Síntoma                                                              | Qué hacer                                                                                                                                                                                                            |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| El celular muestra "Sin conexión"                                    | Verifica que esté en la WiFi del negocio y que Karbon esté abierto en el PC (ícono en la bandeja)                                                                                                                    |
| Cambió la IP del PC y los celulares no conectan                      | Reserva la IP en el router; mientras tanto, vuelve a escanear el QR de Configuración → Celulares                                                                                                                     |
| La tablet del KDS no suena                                           | Toca **Activar sonido** en el tablero (los navegadores bloquean el sonido hasta que se toca la pantalla)                                                                                                             |
| El iPhone no suena con los avisos                                    | Toca la pantalla una vez con la app abierta y revisa que el interruptor de silencio del iPhone no esté activado                                                                                                      |
| La impresora de red no imprime                                       | Configuración → Impresoras → **Imprimir prueba**; revisa la IP y que la impresora esté en la misma red                                                                                                               |
| El ícono de la bandeja dice "Servidor: con problemas"                | Karbon intenta recuperarlo solo cada minuto. Si en unos minutos sigue igual, ciérralo desde la bandeja (**Salir**) y ábrelo de nuevo; si persiste, envía a soporte la carpeta `%APPDATA%\Karbon POS\logs`            |
| Configuración → Sistema dice "La fecha de este equipo está atrasada" | Corrige la fecha y la hora de Windows (**Configuración → Hora e idioma → Establecer la hora automáticamente**). Si el PC tuvo una fecha adelantada y la licencia aparece vencida antes de tiempo, contacta a soporte |
