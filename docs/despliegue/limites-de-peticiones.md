# Límites de peticiones

Para qué: que nadie tumbe el servicio de los demás llamando a la API con un script, una
prueba de estrés o un bug en bucle, y frenar la fuerza bruta en el login y los formularios.
**No** buscan limitar el uso normal. Una persona trabajando rápido hace de 30 a 60
peticiones por minuto, muy por debajo de cualquier límite.

## Cómo funciona

Hay dos capas en la API:

1. **Límite general** (middleware, toda la API menos `/health`). Revisa en este orden:

   | Quién | Se cuenta por | Límite | Variable |
   |---|---|---|---|
   | Con sesión (web y app ya dentro) | **Persona** (huella de su token) | 600 por minuto | `RATE_LIMIT_USER_MAX` |
   | Sin sesión | IP | 300 por minuto | `RATE_LIMIT_GLOBAL_MAX` |
   | Todos | IP (techo) | 3000 por minuto | `RATE_LIMIT_IP_MAX` |
   | Tokens rechazados (401) | IP | 30 por minuto | `RATE_LIMIT_BAD_TOKEN_MAX` |

   - **Por persona:** las personas de un mismo WiFi (misma IP) no se gastan el cupo entre
     ellas, y nadie puede gastar el de otra persona sin tener su token.
   - **Techo por IP:** solo lo alcanza una inundación. Un WiFi con 20 personas trabajando a
     la vez no llega a 1200.
   - **Tokens rechazados:** frena a quien inventa un token nuevo en cada petición para tener
     cupo nuevo cada vez. Las **sesiones vencidas no cuentan** (ver
     [Sesiones vencidas](#sesiones-vencidas-no-son-tokens-inventados)).
   - **Llamadas internas de la web** (el catálogo público armado en el servidor) no cuentan
     por IP: tienen su límite por tienda.

2. **Endpoints sensibles** (cada uno con su límite, más estricto):

   | Endpoint | Límite | Por qué |
   |---|---|---|
   | Login | 30 por minuto por IP y **10 cada 15 min por cuenta** | Lo que frena probar contraseñas es el límite por cuenta. El de IP es alto para que todo un equipo entre junto desde el mismo WiFi |
   | Crear tienda (registro) | 10 por hora por IP | Nadie abre 10 tiendas en una hora |
   | Recuperar contraseña | 10 cada 10 min por IP y **3 cada 15 min por correo** | Que nadie llene la bandeja de entrada de otra persona |
   | Aceptar invitación | 20 cada 10 min por IP | El token no se adivina; es para no dejar probar en bucle |
   | Formulario de contacto | 5 cada 10 min por IP | Disuade a bots simples |
   | Catálogo público (ver) | 120 por minuto por IP y 600 por minuto por tienda | Navegación legítima de clientes; una tienda no consume la cuota de las demás |
   | Catálogo público (pedido o "Solicitar") | 10 cada 10 min por IP | Un cliente no hace más pedidos que eso |
   | Plataforma | 300 lecturas y 30 cambios por minuto por persona del personal | Más que eso es un script o una cuenta robada |
   | Exportar en modo consulta | 1 por día por archivo | Cada exportación recorre toda la tienda |

Las ventanas son **deslizantes**: se cuentan las peticiones de los últimos N segundos o
minutos, no "por día" ni "por minuto del reloj". El cupo se recupera solo a medida que
pasa el tiempo, y las peticiones rechazadas no suman.

## Qué ve la persona

La API responde **429** con:

- la cabecera `Retry-After` (los segundos que faltan),
- `{"error": "rate_limited", "detail": "...", "retry_after": N}` en el límite general,
- un mensaje que dice cuánto esperar, por ejemplo *"Demasiados intentos para esta cuenta.
  Intenta de nuevo en 15 minutos o recupera tu contraseña."*

Lo rechazado no llega a ejecutarse, así que reintentar es seguro para cualquier método:

| Cliente | Espera corta | Espera larga |
|---|---|---|
| App del celular | Hasta 10 s: espera y reintenta una vez, **sin mostrar nada** | Muestra el mensaje. Las ventas quedan en la cola y se envían en la siguiente sincronización: **no se pierden** |
| Web (servidor) | Hasta 3 s: espera y reintenta una vez, sin mostrar nada | Muestra el mensaje de la API |

Con uso normal nadie llega a esto.

## Sesiones vencidas no son tokens inventados

**El problema.** El límite de tokens rechazados cuenta los 401 por IP. Pero un 401 no
siempre es un ataque: la sesión de cada persona vence cada hora y lo normal es que la
web o la app reciba un 401, renueve la sesión y repita. Si eso contara, **muchas personas
detrás de una misma IP** se bloquearían entre ellas sin haber hecho nada raro:

- el WiFi de una tienda o un centro comercial,
- el **CGNAT** de las operadoras móviles: miles de celulares salen a internet por la
  misma IP pública,
- una oficina o universidad con un solo router.

Con pocos usuarios no pasa. Con cientos o miles, en la misma operadora, sí: basta que
30 sesiones venzan en el mismo minuto.

**La solución.**

1. Al validar un token, si su `exp` ya pasó se rechaza **sin preguntarle a Supabase**
   (`is_expired` en `src/infrastructure/auth/jwt_utils.py`). Un token vencido no es
   válido tenga la firma que tenga, así que se puede leer `exp` sin verificar la firma:
   solo se usa para **rechazar**, nunca para dejar pasar.
2. Ese 401 **no suma** al límite de tokens rechazados. Ya no hace falta frenarlo: cuesta
   lo mismo que un diccionario, sin llamada de red.
3. Lo que sí suma: tokens que no vencieron y aun así no valen (firma falsa, inventados,
   revocados). Esos son los que obligan a llamar a Supabase y los que usa quien quiere
   un cupo nuevo en cada petición.

¿Y si alguien inventa tokens con un `exp` en el pasado para no contar? Recibe 401 al
instante, no gasta nada del servidor ni de Supabase y no obtiene nada: cada petición
sigue pasando por el techo por IP (3000 por minuto), igual que una inundación cualquiera.

**Para tus próximas apps (la regla general):**

- **Separa lo normal de lo sospechoso antes de contarlo.** Un error que los clientes
  legítimos producen solos (sesión vencida, versión vieja de la app, reintento tras
  cortarse la señal) no debe sumar al mismo contador que un ataque.
- **No asumas una IP = una persona.** WiFi compartidos, CGNAT y proxies corporativos
  juntan a muchas personas. Cuenta por persona (token, cuenta) cuando puedas y deja por
  IP solo techos altos o lo anónimo.
- **Rechaza barato lo que es seguro rechazar.** Si algo se puede descartar sin ir a la
  base o a un servicio externo, hazlo primero: el ataque cuesta menos que tu defensa.
- **Leer sin verificar sirve para rechazar, nunca para aceptar.** Los claims de un JWT
  sin verificar la firma pueden decirte "ya venció" (rechazo seguro), pero jamás "es
  válido" o "es tal usuario".

## La IP del cliente

Traefik (el proxy de Dokploy) agrega la IP real **al final** de `X-Forwarded-For`. Lo que
venga antes lo puede escribir el propio cliente, así que la API y la web toman **el último
valor**, nunca el primero (`apps/backend/src/presentation/client_ip.py`,
`apps/web/src/lib/http/clientIp.ts`). Con IPv6 se cuenta la red `/64`, porque un mismo
equipo cambia de dirección dentro de ella.

Si algún día se pone **Cloudflare en naranja** delante de la API, la última IP sería la de
Cloudflare. En ese caso pon en Dokploy `CLIENT_IP_HEADER=cf-connecting-ip`. Con otro proxy
más delante de Traefik, `TRUSTED_PROXY_HOPS=2`.

## Dónde se guarda y cuánto cuesta

- **En memoria de cada worker**, sin base de datos ni disco. Revisar un límite es buscar
  una llave en un diccionario: microsegundos.
- Los límites altos guardan **2 números por llave** (ventana actual y anterior), sin
  importar el máximo.
- Las llaves sin uso se borran solas, y hay un tope de 100 000 por límite: nadie puede
  llenar la memoria inventando IPs o tokens.
- **Cada worker cuenta aparte:** con `WORKERS=2` el tope real queda entre 1 y 2 veces el
  número configurado. A nadie se le corta antes.
- **Con varios servidores** habría que pasar el conteo a Redis (~0,2 ms por petición). Con
  un solo VPS no hace falta.

## Ajustar o apagar

Los valores por defecto sirven, así que solo se ponen en Dokploy (*Environment* de la app)
para cambiarlos. Después se redespliega la API. Están en `docker-compose.yml`:
`RATE_LIMIT_ENABLED`, `RATE_LIMIT_USER_MAX`, `RATE_LIMIT_GLOBAL_MAX`, `RATE_LIMIT_IP_MAX`,
`TRUSTED_PROXY_HOPS` y `CLIENT_IP_HEADER`.

**¿Alguien real llegó al límite?** Cada 429 deja una línea en el log de la API, una por
persona o IP y por minuto, sin tokens ni correos:

```bash
docker logs inventory-app-inventory-app-qielwu-api-1 --since 24h 2>&1 | grep rate_limited
```

```
rate_limited kind=user key=t:331f461483d5 path=/api/v1/products/pos retry_after=1
```

`kind` dice qué límite saltó:

| `kind` | Límite |
|---|---|
| `user` | Por persona |
| `anon` | Sin sesión, por IP |
| `ip` | Techo por IP |
| `bad_token` | Tokens rechazados (no vencidos) |
| `login_ip`, `login_account` | Login |

Si es una persona real, sube ese límite. Si es un script, el límite hizo su trabajo.

## Prueba de carga

`apps/backend/scripts/load_test.py` simula personas en caja. Cada una ve productos, busca
en Vender, sincroniza, mira el inicio o vende, y espera de 2 a 8 s entre acciones. **Solo
contra un entorno local**: usa los tokens de desarrollo y crea ventas.

```bash
cd apps/backend && python -m scripts.load_test --base http://localhost:8001 --users 12 50 100 --seconds 60
```

Con `--think-max 0` pide sin parar (como un script), para ver el techo. Para medir el
servidor y no los límites, arranca la API con `SQL_ECHO=false` y los `RATE_LIMIT_*` altos.

### Resultados (31/12/2026)

API con 2 workers limitada a **1 CPU** y Postgres a **1 CPU** (como un VPS chico), con
`SQL_ECHO=false`.

| Personas a la vez | Peticiones/s | p50 | p95 | Errores |
|---|---|---|---|---|
| 12 | 2,2 | 20–45 ms | ~50–400 ms | 0 |
| 50 | 8,9 | 20–40 ms | 48–119 ms | 0 |
| 100 | 17,4 | 20–35 ms | 136–233 ms | 0 |
| 200 | 24,6 | 1,4–3 s | 4–7 s | 0 (saturado) |

- **Con 1 CPU para la API aguanta bien hasta ~100 personas trabajando a la vez.** Desde
  ~150 se satura la CPU: sigue sin errores, pero lento. Con 2 CPU para la API el techo se
  duplica, aproximadamente.
- **Pool de conexiones:** con el que traía SQLAlchemy por defecto (5 por worker), 100
  personas tenían p95 de 1,3 s, porque cada pico abría y cerraba conexiones nuevas. Con 10
  fijas + 10 extra (`DB_POOL_SIZE` / `DB_MAX_OVERFLOW`) bajó a 233 ms.
- **Con los límites activados:**
  - 12 y 50 personas normales: **ningún 429**.
  - Un script sin pausas desde una sola sesión: le pasaron ~1190 por minuto (600 × 2
    workers). El resto (17 136 en 40 s) se rechazó en 1–2 ms cada uno.
  - El log tuvo una sola línea.
- **Ventas simultáneas:** 200 ventas a la vez de un producto con 30 unidades → exactamente
  30 vendidas, 170 rechazadas, stock final 0.
