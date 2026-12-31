# Revisión de carga y seguridad (antes de la prueba de 14 días)

Revisión del backend del 30/12/2026, pensando en la prueba de la app con 12 personas durante 14 días.
Incluye una **medición real**: la API con 2 workers (como en producción) y un Postgres desechable,
más un script con muchos usuarios a la vez.

## Estado (31/12/2026): todo corregido

| Punto | Arreglo | PR |
|---|---|---|
| 1. Límite general por IP | Por persona, con techo alto por IP | #128 |
| 2. IP falsificable | Solo proxies de confianza (`TRUSTED_PROXY_HOPS`, `CLIENT_IP_HEADER`) | #128 |
| 3. Docs públicas | Apagadas en production (`API_DOCS_ENABLED`) | este |
| 4. Sync con ventas que nadie usa | La web y la app piden `entities: ["product"]` | este |
| 5. Conexiones a la base | `pool_pre_ping`, `pool_recycle`, 10 + 10 | #128 |
| 6. Límites de tamaño | 1000 cambios por envío (la app manda de a 200); peticiones de 6 MB como máximo (413); fotos y CSV dejan de leer al pasar su máximo | este |

Además, la pantalla **"Actualiza la app"** (`MOBILE_MIN_VERSION`) tiene un botón a Google Play y
sale en cualquier pantalla, también antes de entrar. Cómo usarla: `docs/mobile/ACTUALIZAR-APP.md`.

El resto del documento es la revisión tal como se hizo, antes de los arreglos.

## Resumen

- **Nada bloquea el event loop en el uso normal.** Todo lo lento se corre en otro hilo:
  - correo (SMTP),
  - Supabase Auth (login, validar token, recuperar contraseña),
  - fotos (Pillow para R2; Cloudinary va por HTTP async).
- **Las ventas simultáneas son seguras.** El stock se descuenta con un solo `UPDATE ... WHERE
  cantidad >= pedido`, que es atómico, y los productos se bloquean en orden.
- **La capacidad sobra para 12 personas.** 12 usuarios **sin ninguna pausa** (cada uno pide lo
  siguiente apenas recibe la respuesta) generan ~120 peticiones por segundo, con respuestas de
  ~100 ms (p95 ~200 ms). 12 personas reales generan menos de 5 por segundo.
- **Hay 1 cosa a corregir antes de la prueba:** el límite general de peticiones es **por IP** y
  puede cortar a varias personas que usan el mismo WiFi (punto 1).
- **Hay 3 mejoras de seguridad y 3 de rendimiento**, ninguna urgente para 12 personas.

## Medición

Entorno: la misma imagen del backend, `uvicorn --workers 2`, Postgres 16, todo en esta PC. La API
corría en modo DEBUG (lo pide el login de prueba), que además registra cada consulta SQL. Por eso
los números son **peores** que los de producción.

Cada usuario repite, en bucle:
1. lista de productos,
2. productos de Vender,
3. sincronización (`/sync/pull`),
4. resumen del inicio,
5. una venta.

| Prueba | Peticiones/s | Respuesta típica (p50) | p95 | Errores |
|---|---|---|---|---|
| 12 usuarios sin pausa, 45 s | 122 | 70–100 ms | 130–215 ms | 0 |
| 60 usuarios sin pausa, todos vendiendo **el mismo** producto | 72 | 0,4–1,4 s | 1–4,8 s | 0 |
| 200 ventas **a la vez** de un producto con 30 u. | — | — | — | 30 vendidas, 170 rechazadas (409), stock final **0** |

- Con 12 usuarios, `/health` (que mide si el event loop se traba) siguió en ~16 ms.
- Con 60 usuarios todo se vuelve lento porque las 60 ventas esperan el bloqueo de la **misma
  fila** de stock. En la vida real cada tienda vende productos distintos y nadie vende 60 veces
  por segundo.
- La carrera de 200 ventas comprueba que **nunca se vende de más** ni el stock queda negativo.

## Hallazgos

### 1. El límite general de peticiones es por IP (corregir antes de la prueba)

`presentation/middleware/rate_limit.py`: **300 peticiones por minuto por IP**, contadas aparte
en cada worker. Las personas de una misma tienda (o de una misma red de celular) suelen salir por
la **misma IP**:

- La web pide varias cosas por pantalla.
- El celular sincroniza cada 5 minutos y en cada venta.

Con varias personas activas en el mismo WiFi se puede llegar a 300 en un minuto, y entonces la
API responde **429 "Demasiadas solicitudes"** a todas. En la medición, 12 usuarios desde una
misma IP recibieron 429 en el 98 % de las peticiones.

Además, el catálogo público que arma el servidor de la web llega a la API sin la IP del visitante.
Todas las visitas a todos los catálogos comparten ese mismo cupo.

**Arreglo:** contar por **usuario** cuando la petición trae token, y por IP solo cuando no.
Subir el máximo y no contar las llamadas internas de la web.

### 2. La IP del cliente se puede falsificar (seguridad, media)

La API es pública en `api.tutiendamiga.digital`, porque el celular la usa directo. Igual que
`dependencies.py`, `auth.py` y `public_leads.py`, toma la IP del **primer** valor de
`X-Forwarded-For`, y ese valor lo puede escribir cualquiera. Traefik **agrega** la IP real al
final. La web hace lo mismo en `src/lib/http/clientIp.ts`. Con eso alguien puede saltarse los
límites por IP de:
- login (10 por minuto),
- recuperar contraseña,
- invitaciones,
- formularios públicos,
- pedidos del catálogo.

Las contraseñas igual las valida Supabase Auth.

**Arreglo:** usar la IP que agrega el proxy de confianza (el **último** valor que puso Traefik)
y no la primera.

### 3. La documentación de la API está pública (seguridad, baja)

`https://api.tutiendamiga.digital/docs` y `/openapi.json` responden 200 sin sesión. Muestran
todos los endpoints y sus campos. No da acceso a datos, pero ayuda a quien quiera atacar.

**Arreglo:** apagar `docs_url`, `redoc_url` y `openapi_url` cuando `ENVIRONMENT=production`.
El `openapi.json` del repo se sigue generando en CI.

### 4. El sync manda ventas y movimientos que nadie usa (rendimiento)

`/sync/pull` devuelve productos, **todas las ventas** y **todos los movimientos de stock**
desde la fecha pedida. El celular y la web solo usan los productos (`engine.ts` salta lo demás).
La primera sincronización de un equipo baja todo el historial de la sucursal: en la medición,
1337 ventas fueron **1,2 MB y ~150–200 ms de CPU** armando el JSON.

Pasa al iniciar sesión, al reinstalar o en un equipo nuevo. A los 14 días de una tienda con
movimiento será más. Es trabajo de CPU dentro del event loop y datos móviles del usuario.

**Arreglo:** que el cliente pida solo el catálogo (un campo nuevo en el pedido, por ejemplo
`entities: ["product"]`). Las apps viejas siguen recibiendo todo, así que es compatible.

### 5. Conexiones a la base (rendimiento y estabilidad, baja)

`config/database.py` usa los valores por defecto de SQLAlchemy:
- 5 conexiones por worker más 10 extra;
- sin `pool_pre_ping`.

Si Postgres se reinicia (un deploy o el backup), la primera petición de cada conexión vieja falla
con error 500.

**Arreglo:** `pool_pre_ping=True`, `pool_recycle` y un tamaño de pool explícito (por ejemplo 10 + 10).

### 6. Límites de tamaño (seguridad, baja)

- `POST /sync/push` no tiene un máximo de cambios por envío.
- Las fotos y el CSV se leen enteros antes de revisar el tamaño. Requieren sesión, así que es poco
  probable que se abuse.

**Arreglo:** `max_length` en `changes` (por ejemplo 500) y cortar la lectura apenas pase el máximo.

**Hecho:** 1000 cambios por envío como máximo; el motor de sync manda de a 200, así una cola
de días sin internet nunca llega al máximo. `middleware/body_limit.py` rechaza con 413 toda
petición de más de 6 MB, antes de leerla si trae `Content-Length` y apenas pasa el máximo si no.

### 7. Para vigilar (no requiere cambio ahora)

- **Supabase Auth (GoTrue):** el backend lo llama desde su contenedor, así que Auth ve **una
  sola IP** para todos los logins y renovaciones de sesión. Sus límites por IP los comparten todos
  los usuarios. Con 12 personas y sesiones de 1 hora no se llega, pero hay que revisarlo antes de
  crecer.
- **Límites en memoria:** los límites y la caché de tokens viven en cada worker. Con un solo
  servidor está bien. Con varios servidores habría que pasarlos a Redis.

## Lo que está bien (revisado)

- **Producción no puede arrancar con `DEBUG=true`.** `settings.py` lo rechaza, y en DEBUG la API
  aceptaría tokens de prueba.
- **Validar el token no traba el event loop.** Se hace en otro hilo y se cachea 60 s.
- **Los clientes de Supabase no guardan sesiones.** No renuevan tokens por su cuenta ni mezclan
  sesiones entre usuarios.
- **Los trabajos automáticos corren una sola vez.** Toman un bloqueo de Postgres aunque haya 2 workers.
- **El sync no hace N+1.** Los productos, su stock y sus lugares se piden en bloque, y las ventas
  con sus ítems (`selectinload`).
- **El celular no satura el servidor:**
  - sincroniza cada 5 minutos y solo con la app abierta;
  - las consultas se cachean de 30 s a 5 min;
  - el primer sync tiene 60 s de espera y los siguientes 20 s.
- **Lo relacionado con fotos:**
  - las fotos se suben sin bloquear;
  - los borrados se resuelven por dirección y con prefijo de la tienda;
  - las rutas con `..` se rechazan.
- **Las contraseñas no las guarda el backend en producción.** Las maneja Supabase Auth; el PBKDF2
  local es solo de DEBUG.

## Orden sugerido

| PR | Qué | Antes de la prueba |
|---|---|---|
| 1 | Límite general por usuario y más alto (1) + IP de confianza (2) | **Sí** |
| 2 | Sync solo con catálogo (4) | Recomendado |
| 3 | Docs apagadas en producción (3), pool (5), límites de tamaño (6) | Recomendado |
