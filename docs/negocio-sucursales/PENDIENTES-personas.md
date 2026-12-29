# Pendientes: personas, invitaciones y tienda propia

Ideas acordadas para hacer más adelante (2026-12-29). Vienen de un caso real en
producción: una tienda pagada invitó como cajero al dueño de otra tienda (sin pago, en
modo lectura) que entra con Google.

Ya resuelto en #116 y #117 (para no repetirlo):

- La invitación encuentra la cuenta sin importar mayúsculas en el correo.
- "Continuar con Google" en la invitación: quien ya tiene cuenta suma la tienda; alguien
  nuevo crea su cuenta directamente en esa tienda, sin tienda propia ni contraseña. Solo
  sirve la cuenta de Google del correo invitado.
- "Entrar con Google" de alguien nuevo con una invitación pendiente lo une a esa tienda,
  en vez de crearle una vacía (web y app).
- El botón de Google no aparece en la invitación para Hotmail, Outlook, Yahoo, iCloud,
  etc. (nunca son de Google).
- Una tienda propia sin pago no impide unirse a otra pagada ni vender en ella: el pago
  es de cada tienda.

---

## 1. "Crear mi propia tienda" (para quien ya trabaja en otra)

**Caso:** alguien entró como cajero por invitación y quiere tener su propio negocio. Como
cajero no ve ninguna configuración y hoy no tiene cómo hacerlo (salvo otra cuenta con otro
correo).

**Decisión:** que lo haga él mismo, desde la app. No por WhatsApp ni desde el admin de
Plataforma: es un paso manual para nosotros y una espera para él, y es el usuario que más
fácil se vuelve cliente (ya usa la app).

**Cómo:**

- En **"Cambiar de tienda"** (web: menú de la cuenta; app: Más), debajo de sus tiendas:
  **"Crear mi propia tienda"**. Lo ve cualquier persona (cajero, encargado o dueño): no
  depende de los permisos de la tienda donde está.
- Pide lo mismo que "Crear tienda": nombre del negocio y país (moneda y hora salen del
  país, y se pueden cambiar hasta abrir la primera caja).
- Crea la tienda y una membresía de **dueño** para esa misma cuenta. Sus otras tiendas y
  roles no cambian. Entra a la tienda nueva al crearla (queda como la última elegida).
- En la app, el botón abre esa pantalla en la web (como hoy "Crear tienda"), o una
  pantalla propia más adelante.

**Prueba gratis (el cuidado):**

- **Una prueba gratis por cuenta.** Si la cuenta ya tuvo una tienda con prueba (como dueña),
  la tienda nueva nace **sin prueba**: en modo lectura hasta que pague.
- Así nadie encadena pruebas creando tiendas una tras otra.
- Una persona que hasta ahora solo fue cajero o encargado sí tiene su prueba.

**Plataforma:**

- Ver que esa tienda la creó alguien que ya trabajaba en otra (de qué tienda venía).
- Desde ahí se puede regalar una prueba (casos raros) o mover la tienda a otra persona.

**A revisar al hacerlo:**

- Backend: endpoint autenticado tipo `POST /me/stores` (nombre, país). No pasa por la
  política de modo lectura de la tienda actual (es crear otra, no escribir en esta).
  Límite de intentos. Reutilizar lo de `RegisterStoreOwnerUseCase` (tienda, sucursal
  Principal, locale).
- La regla de "una prueba por cuenta" necesita saber si la cuenta ya fue dueña de una
  tienda con prueba (membresías de dueño, aunque esa tienda esté archivada).
- Capacidad nueva en `capabilities.py` (catálogo de Funcionalidades).
- Pruebas: cajero crea su tienda; la segunda tienda de un dueño nace sin prueba; sus
  roles en otras tiendas no cambian; entra a la nueva; app y web.

---

## 2. Invitación a un correo que existe en Supabase pero no tiene cuenta en la app

**Caso:** alguien probó "Entrar con Google" en la **app** sin tener tienda. Supabase crea el
usuario de Google, pero la app responde "sin tienda" (`NoStoreForAppError`) **antes** de
crear la cuenta en `users`. Después lo invitan:

- La invitación no encuentra cuenta (`users`) → le muestra "crear cuenta" (nombre y
  contraseña).
- Al enviar, Supabase dice que ese correo ya existe → hoy falla con un 502 ("Tu cuenta fue
  creada pero no se pudo iniciar sesión…"), y no queda unido.

Con #116 ya tiene salida si toca **"Continuar con Google"**. Pero con contraseña sigue
fallando.

**Qué hacer:**

- En `POST /user-invitations/accept`, si Supabase responde que el correo ya está registrado:
  409 con un mensaje claro ("Ese correo ya entra con Google. Usa Continuar con Google para
  unirte."), sin dejar nada a medias.
- La web muestra ese mensaje junto al botón de Google.
- Opcional: al ver la invitación, preguntar a Supabase (admin) si el correo ya existe ahí,
  para mostrar directamente "Continuar con Google".

## 3. Cuenta de Google que escribe una contraseña en la invitación

**Caso:** el correo ya tiene cuenta, pero esa cuenta entra **solo con Google** (no tiene
contraseña). La invitación le pide "Tu contraseña"; la que escriba falla con "La contraseña
no es correcta…". Fue lo que pasó en producción antes de #116.

**Qué hacer:**

- Si sabemos que la cuenta es de Google (proveedor en Supabase), en "Únete a…" mostrar
  primero **"Continuar con Google"** y la contraseña como segunda opción.
- Si no lo sabemos, que el error de contraseña diga: "Si entras con Google, usa Continuar
  con Google".
