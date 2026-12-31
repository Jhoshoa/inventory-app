# Leer códigos: cámara y lectores USB/Bluetooth

Cómo leen los códigos la app y la web, qué se hizo para que lean mejor y qué tener en
cuenta al comprar o configurar un lector.

## Por qué un lector dedicado "siempre" lee

| | Lector dedicado | Cámara del celular |
|---|---|---|
| Enfoque | Fijo, con mucha profundidad: nítido de cerca y de lejos | No enfoca a menos de ~10 cm. Si lo pegas a un código chico, queda borroso |
| Lectura | El láser o lineal lee **una línea**, cientos de veces por segundo. En una bolsa arrugada basta que una línea cruce todas las barras | Necesita ver **todo** el código nítido |
| Luz | Propia y **roja**: el azul, el verde y el negro se ven oscuros | La del ambiente. Un azul claro sobre blanco tiene poco contraste |

## Qué hace la app para leer mejor

### Celular (Vender → Escanear, Productos, Traspasos)

- **Acercar:** Normal, Cerca o Más cerca, más o menos 2× y 3×. Para códigos chicos se aleja
  el celular a 15–20 cm, donde sí enfoca, y se acerca la imagen. Se recuerda el último
  elegido.
- **Linterna:** para poca luz y códigos de color claro. Se apaga sola al cerrar el lector.
- **Consejo:** si en 5 s no lee nada, explica cómo ayudarlo (alejar, acercar, linterna,
  inclinar para evitar el reflejo en bolsas brillantes).
- **Lector:** el del sistema (ML Kit en Android, AVFoundation en iOS), con enfoque continuo.

El zoom y la linterna ya vienen en la cámara que tiene la app (`expo-camera`), así que
llegan al teléfono con un **update** (`update:preview` / `update:production`), sin build
nuevo.

### Web (Vender → Cámara, Productos, formulario de producto)

- **Resolución 1280×720:** sin pedirla, muchos navegadores daban 640×480 y los códigos
  chicos quedaban con muy pocos píxeles.
- **Lector nativo del navegador** (`BarcodeDetector`) donde existe: Chrome y Edge en Android,
  ChromeOS y macOS. Donde no existe (Safari, Firefox, Chrome en Windows), usa ZXing en modo
  "intentar más fuerte".
- **Solo el centro** de la imagen (donde está el marco), con 960 px de lado como máximo: cada
  intento procesa poco, aunque la cámara dé mucha resolución.
- **Un intento de cada dos con el canal rojo y más contraste**, como un lector de luz roja.
  Ayuda con códigos azules, claros o con poca luz.
- **Enfoque continuo, acercar (2×, 3×) y linterna** si el equipo lo permite (sobre todo
  Chrome en Android). Si no los tiene, los botones no aparecen.
- Un intento cada 150 ms y nunca dos a la vez: en un equipo lento lee más despacio, sin
  trabar la pantalla.

**Nada de esto cambia la cámara del equipo.** El contraste se aplica a una copia de la
imagen en memoria. El zoom, la linterna y el enfoque son de esta transmisión de video: al
cerrar el lector se apaga y la cámara queda como estaba. Lo único que se guarda es el último
zoom elegido, en la app.

## Lectores USB o Bluetooth

Sirve cualquier lector que funcione **"como teclado"**, que es como vienen casi todos. No
hay que instalar ni configurar nada en la app.

- **Web, en Vender y en Productos:**
  - Con el cursor en el buscador: el lector "escribe" el código, manda Enter y el producto
    se suma a la venta (o se abre).
  - Con el cursor fuera de un campo (después de tocar un botón, la lista o la venta): la web
    reconoce al lector por la velocidad a la que escribe. Un código entero llega en
    milisegundos, y nadie teclea así. Lo usa igual y frena ese Enter, para que no "toque" el
    botón que tenía el foco.
  - Con el cursor en otro campo (el nombre del cliente, una cantidad), o con una ventana
    abierta, no hace nada: ahí la persona está escribiendo a propósito.
- **Celular** (lector Bluetooth): con el cursor en el buscador de Vender, código + Enter.

### Tolerancias (web y celular)

- **Bloq Mayús activado:** el lector invierte las letras ("pan-01"). Se encuentra igual
  "PAN-01".
- **Idioma de teclado distinto:** el lector teclea por la **posición** de la tecla, no por
  el símbolo:
  - Lector en inglés y computadora en español: el guion sale como `'`.
  - Al revés: sale como `/`.

  Como un código válido solo tiene A-Z, 0-9 y guion, esos símbolos se corrigen a guion sin
  confundir ningún código. Lo correcto igual es configurar el lector en el mismo idioma que
  la computadora: el manual trae códigos para escanear que lo cambian.
- **Espacios o caracteres invisibles** que agregan algunos lectores: se quitan.

### Al comprar un lector

1. **Que sea 2D (de imagen).** Nuestras etiquetas son **QR**, y un lector láser o lineal
   (1D) no lee QR. Uno 2D lee los dos tipos y cuesta parecido.
2. **Que termine con Enter** (casi todos vienen así). Si manda Tab, el producto no se agrega
   solo.
3. **Inalámbrico o con soporte:** que lea apoyado sobre el mostrador (modo
   "presentación") es cómodo para la caja.

## Nuestras etiquetas

Son QR negro sobre blanco, con contenido corto y corrección de errores media, así que se
leen bien en cualquier orientación. La etiqueta de 20×10 mm deja un QR de ~8 mm: se lee,
pero queda justo. Si se puede, usa **30×20 mm** o más. Al imprimir, no uses "ajustar a la
página", porque achica todo.

## Lo que el código no arregla

Un código arrugado sobre el plástico, o con un reflejo justo encima. Ayuda inclinar el
equipo, el zoom y la linterna, pero a veces hay que estirar la bolsa, igual que con un
lector dedicado.
