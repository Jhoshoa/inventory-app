# Cambiar el dominio de producción

Guía para pasar de `tutiendamiga.digital` a otro dominio (por ejemplo `tutiendamiga.com`), en
orden y sin cortar el servicio. En los ejemplos:

- **viejo** = `tutiendamiga.digital`
- **nuevo** = `NUEVO.com` (cámbialo por el tuyo)

La idea: primero se **prepara todo el dominio nuevo en paralelo** (el viejo sigue
funcionando), después se hace **un solo cambio de variables y un deploy**, y al final el viejo
**redirige** al nuevo durante un buen tiempo. Nada se borra al principio.

**Cuándo empezar:** al menos **3 meses antes de que venza el dominio viejo**
(`tutiendamiga.digital` vence en septiembre, así que a más tardar en junio). Y aun así
**renueva el viejo un año más** (Fase 4): sostiene las redirecciones del SEO, los enlaces ya
compartidos y las apps que todavía no se actualizaron.

## Resumen de lugares

| Lugar | Qué se cambia | Fase |
|---|---|---|
| Registrador del dominio nuevo | Nameservers de Cloudflare | 0 |
| Cloudflare DNS (nuevo) | `@`, `www`, `api` → IP del VPS; registros de Brevo | 0 |
| Brevo | Autenticar el dominio nuevo y el remitente `noreply@NUEVO.com` | 0 |
| Google Cloud (OAuth) | Agregar origen, redirect y dominio autorizado nuevos | 0 |
| Dokploy → Domains | Agregar los dominios nuevos a `web` y `api` (sin quitar los viejos) | 0 |
| Cloudflare R2 | Dominio propio `fotos.NUEVO.com` + regla de caché | 0 (solo si cambias el de fotos) |
| Dokploy → Environment | `APP_URL`, `SITE_DOMAIN`, `SUPPORT_EMAIL`, `SMTP_FROM_EMAIL`, y las que tengas puestas a mano | 1 |
| Base de datos | Direcciones de fotos de R2 (solo si cambias el de fotos) | 1 |
| Código (PR) | `apps/mobile/eas.json`, scripts de `apps/mobile/package.json`, ejemplos y textos | 2 |
| App del celular | `update:preview` / `update:production` | 2 |
| Cloudflare (viejo) | Redirección 301 de `@` y `www` al nuevo | 3 |
| Google Search Console | Verificar el nuevo y usar "Cambio de dirección" | 3 |
| Google Play, redes, tarjetas | Sitio web, política de privacidad, correo de soporte | 3 |
| Limpieza | Quitar lo viejo de Dokploy, Google y Brevo | 4 (meses después) |

**Lo que NO cambia:** Cloudinary (sus fotos son `res.cloudinary.com/...`), la base de datos
(salvo las fotos de R2), los secretos de Auth (`JWT_SECRET`, claves anon/service), el id de la
app `digital.tutiendamiga.app` (Google Play no deja cambiarlo nunca) y el esquema
`tutiendamiga://` de la app (no es un dominio, es el nombre con que el celular abre la app).

---

## Fase 0 — Preparar el dominio nuevo (no afecta a nadie)

### 0.1 Cloudflare

1. Compra el dominio. En Cloudflare → *Add a domain* → `NUEVO.com`, plan Free.
2. En el registrador, cambia los nameservers por los 2 que da Cloudflare (igual que se hizo con
   Hostinger, ver [cloudflare-r2-fotos.md](cloudflare-r2-fotos.md)). DNSSEC apagado en el
   registrador mientras se cambia.
3. En *DNS → Records*, con la IP del VPS (la misma que tiene hoy `tutiendamiga.digital`):

   | Tipo | Nombre | Contenido | Proxy |
   |---|---|---|---|
   | A | `@` | IP del VPS | **DNS only** (nube gris) |
   | A | `www` | IP del VPS | DNS only |
   | A | `api` | IP del VPS | DNS only |

   Nube gris, como hoy: Dokploy saca el certificado HTTPS (Let's Encrypt) y necesita que el
   tráfico llegue directo.
4. *SSL/TLS → Edge Certificates*: *Minimum TLS Version* 1.2.

Comprueba: `dig +short NUEVO.com` y `dig +short api.NUEVO.com` devuelven la IP del VPS.

### 0.2 Brevo (correos)

1. Brevo → *Senders, Domains & Dedicated IPs* → *Domains* → *Add a domain* → `NUEVO.com`.
2. Crea en Cloudflare DNS los registros que pide (código de Brevo, DKIM y DMARC), todos
   DNS only. Espera a que Brevo los marque como verificados.
3. *Senders* → agrega `noreply@NUEVO.com` (y `hola@NUEVO.com` si lo usas de soporte).

Sin esto los correos de confirmación, recuperación e invitación llegan a spam o Brevo los
rechaza. Las credenciales `SMTP_USER` / `SMTP_PASSWORD` **no cambian**.

### 0.3 Google Cloud (Entrar con Google)

*APIs & Services → Credentials* → el cliente OAuth (Web). **Agrega**, sin quitar los viejos:

- *Authorized JavaScript origins*: `https://NUEVO.com`
- *Authorized redirect URIs*: `https://NUEVO.com/auth/v1/callback`

*OAuth consent screen* (*Branding*): agrega `NUEVO.com` a *Authorized domains*, y cambia la
página de inicio, la de privacidad y la de términos a las del dominio nuevo. Si Google pide
verificar el dominio nuevo, hazlo con el registro TXT que indica (en Cloudflare DNS).

`GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` **no cambian**.

### 0.4 Dokploy → Domains

En la app `inventory-app`, **agrega** (no edites ni borres los que hay):

| Servicio | Dominio | Puerto | HTTPS |
|---|---|---|---|
| `web` | `NUEVO.com` | 3010 | Let's Encrypt |
| `web` | `www.NUEVO.com` (si lo quieres) | 3010 | Let's Encrypt |
| `api` | `api.NUEVO.com` | 8001 | Let's Encrypt |

Usa el mismo puerto que tienen hoy los dominios viejos de cada servicio. Haz *Deploy* para
que Traefik tome los dominios (todavía con las variables viejas: no cambia nada para nadie).

Comprueba:

```bash
curl -sI https://NUEVO.com | head -1
```

```bash
curl -s https://api.NUEVO.com/health/live
```

La web responde `200` y la API su estado. Que el certificado sea válido (sin `-k`).

### 0.5 Cloudflare R2 (solo si también cambias el dominio de las fotos)

Puedes **no** cambiarlo: `fotos.tutiendamiga.digital` puede seguir siendo el dominio de las
fotos aunque la web sea `NUEVO.com`. Es lo más simple, pero obliga a mantener el dominio viejo
pagado para siempre. Si lo cambias:

1. R2 → bucket `tutiendamiga-fotos` → *Settings* → *Custom Domains* → *Connect Domain* →
   `fotos.NUEVO.com`. **Deja conectado también `fotos.tutiendamiga.digital`**: los dos sirven el
   mismo bucket.
2. En la zona `NUEVO.com` crea la misma *Cache Rule* "Fotos R2" (hostname igual a
   `fotos.NUEVO.com`, Edge TTL y Browser TTL 1 año).
3. Prueba con una foto que ya exista, cambiando solo el dominio (usa GET, no `-I`):

   ```bash
   curl -s -o /dev/null -D - https://fotos.NUEVO.com/<ruta-de-una-foto>/large.webp | grep -iE "^HTTP|cf-cache-status"
   ```

---

## Fase 1 — El cambio (un deploy)

Elige un horario tranquilo. **Todos los usuarios tendrán que volver a entrar**: la sesión de la
web vive en cookies del dominio viejo, y el navegador no las lleva al nuevo.

### 1.1 Variables en Dokploy → Environment

| Variable | Valor nuevo | Para qué |
|---|---|---|
| `APP_URL` | `https://NUEVO.com` | Web, Auth (correos, Google), CORS, enlaces |
| `SITE_DOMAIN` | `NUEVO.com` | El dominio que se muestra en la web |
| `SUPPORT_EMAIL` | `hola@NUEVO.com` | Contacto en la web |
| `SMTP_FROM_EMAIL` | `noreply@NUEVO.com` | Remitente de todos los correos |
| `R2_PUBLIC_URL` | `https://fotos.NUEVO.com` | **Solo** si hiciste 0.5 y harás 1.2 en el mismo momento |

Si además tienes puestas a mano `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS` o `EMAIL_LOGO_URL`,
cámbialas también (si no están, salen solas de `APP_URL`). `SMTP_FROM_NAME`, la marca y el
resto quedan igual.

`APP_URL` también arma `GOTRUE_SITE_URL`, el permiso de vuelta de Google y los enlaces de los
correos: por eso no hay nada que cambiar dentro de Auth.

### 1.2 Fotos de R2 en la base (solo si cambias `R2_PUBLIC_URL`)

La base guarda la dirección completa de cada foto. La API solo reconoce como suyas las fotos
que empiezan con `R2_PUBLIC_URL`: si cambias la variable sin esto, las fotos viejas no se ven en
la web (el navegador solo deja cargar el dominio de fotos configurado) y al reemplazarlas no se
borran del bucket.

El cambio es solo el comienzo de la dirección; los archivos del bucket no se tocan. Justo
antes del deploy, en el VPS:

```bash
docker exec -i inventory-app-inventory-app-qielwu-inventory-db-1 psql -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
UPDATE products
   SET photo_url = replace(photo_url, 'https://fotos.tutiendamiga.digital/', 'https://fotos.NUEVO.com/'),
       version = version + 1,
       updated_at = now()
 WHERE photo_url LIKE 'https://fotos.tutiendamiga.digital/%';
UPDATE stores SET storefront_logo_url = replace(storefront_logo_url, 'https://fotos.tutiendamiga.digital/', 'https://fotos.NUEVO.com/')
 WHERE storefront_logo_url LIKE 'https://fotos.tutiendamiga.digital/%';
UPDATE stores SET storefront_banner_url = replace(storefront_banner_url, 'https://fotos.tutiendamiga.digital/', 'https://fotos.NUEVO.com/')
 WHERE storefront_banner_url LIKE 'https://fotos.tutiendamiga.digital/%';
UPDATE stores SET storefront_payment_qr_url = replace(storefront_payment_qr_url, 'https://fotos.tutiendamiga.digital/', 'https://fotos.NUEVO.com/')
 WHERE storefront_payment_qr_url LIKE 'https://fotos.tutiendamiga.digital/%';
COMMIT;
SQL
```

Sube `version` de cada producto para que la app del celular baje la dirección nueva al
sincronizar. Antes, prueba el `SELECT count(*) ... WHERE photo_url LIKE 'https://fotos.tutiendamiga.digital/%'`
para saber cuántas filas cambiarán.

### 1.3 Deploy

En Dokploy, *Deploy*. La web **se reconstruye** (`APP_URL`, `SITE_DOMAIN` y `R2_PUBLIC_URL` se
meten en el build y en el permiso de imágenes del navegador), así que tarda lo de siempre.

### 1.4 Revisión (en el dominio nuevo)

1. Abrir `https://NUEVO.com`: carga con candado válido y los enlaces de la página usan el dominio nuevo.
2. Entrar con correo y contraseña.
3. *Continuar con Google*: el selector de Google dice `NUEVO.com` y vuelve con la sesión.
4. Crear una cuenta de prueba: llega "Confirma tu correo" desde `noreply@NUEVO.com`, con el logo,
   y el enlace abre `NUEVO.com`.
5. ¿Olvidaste tu contraseña? → el correo llega y el enlace funciona.
6. Invitar a alguien: el enlace del correo es `https://NUEVO.com/invite/...`.
7. Catálogo público de una tienda: `https://NUEVO.com/t/<tienda>` con sus fotos.
8. Subir una foto de producto (Cloudinary y, si tienes una tienda en R2, también R2).

---

## Fase 2 — Código y app del celular

La app instalada tiene la dirección de la API **dentro del paquete**
(`https://api.tutiendamiga.digital`). Por eso `api.tutiendamiga.digital` tiene que seguir
funcionando (Fase 3) hasta que todos tengan la versión nueva.

### 2.1 PR con el dominio nuevo

| Archivo | Qué cambiar |
|---|---|
| `apps/mobile/eas.json` | `EXPO_PUBLIC_API_URL` → `https://api.NUEVO.com`, `EXPO_PUBLIC_WEB_URL` → `https://NUEVO.com` |
| `apps/mobile/package.json` | Las mismas 2 direcciones en `update:preview` y `update:production` |
| `apps/mobile/src/config/easJson.test.ts` | La dirección esperada |
| `apps/web/src/lib/brand.ts` | Los valores por defecto (`domain`, `siteUrl`, `supportEmail`) |
| `.env.example`, `.env.local.example`, `apps/backend/.env.example` | `SMTP_FROM_EMAIL`, `SITE_DOMAIN` |
| `apps/backend/src/domain/entities/capabilities.py` | El ejemplo `tutiendamiga…/t/mi-tienda` (si cambia el nombre) |
| `apps/web/promo/` | Textos de cierre de los videos (`studio.mjs`, `README.md`) |
| `docs/` y `supabase/email-templates/README.md` | Los ejemplos con el dominio |

Las pruebas que usan `tutiendamiga.digital` como dato de ejemplo (correo, sesión, caché)
pueden quedar así: no dependen del dominio real.

**No cambies** `scheme: "tutiendamiga"`, `tutiendamiga://auth/callback` (en `auth.py`, el
`docker-compose.yml` y las pruebas) ni `digital.tutiendamiga.app`.

Para encontrar todo:

```bash
git grep -n "tutiendamiga.digital"
```

### 2.2 Llevarlo al celular

Después de mergear, según [../mobile/ACTUALIZAR-APP.md](../mobile/ACTUALIZAR-APP.md):

```bash
cd ~/inventory-app-apk && git pull && pnpm install && cd apps/mobile
```

```bash
pnpm run update:preview --message "dominio nuevo"
```

Y `update:production` para la de Play Store. No hace falta un build: las direcciones son JS.

### 2.3 Quién recibe el cambio (y quién no)

- **Update (OTA, `update:production`):** no pasa por la Play Store. La app lo descarga sola
  al abrirse con internet, **aunque la persona tenga desactivadas las actualizaciones
  automáticas** de la Play Store. El cambio de dirección de la API va por aquí, así que les
  llega igual.
- **Build nuevo en la Play Store:** solo hace falta si cambias algo nativo, como el **nombre
  que se ve bajo el ícono** o el ícono. Ese sí depende de que la persona actualice. Si no lo
  hace, la app sigue funcionando: solo ve el nombre viejo.
- **Quien no abra la app** en todo el periodo no recibe el update. Por eso
  `api.tutiendamiga.digital` sigue funcionando en la Fase 3 y no se quita hasta la Fase 4.
- **Las reseñas, estrellas y descargas no se pierden:** van atadas al id
  `digital.tutiendamiga.app`, que no cambia, ni con el dominio ni con el nombre.
- **La sesión en el celular sigue abierta:** el refresh token está guardado en el teléfono y
  no depende del dominio. En la **web**, en cambio, cada persona tiene que **iniciar sesión
  una vez más**, porque las cookies son de cada dominio.

---

## Fase 3 — El dominio viejo redirige

No dejes que el viejo muera: hay enlaces del catálogo (`/t/<tienda>`) compartidos por
WhatsApp, correos ya enviados (invitaciones, confirmaciones) y apps sin actualizar.

1. En Cloudflare, zona `tutiendamiga.digital`, pon **en naranja (Proxied)** los registros `@` y
   `www`. Las redirecciones de Cloudflare solo funcionan con tráfico que pasa por Cloudflare.
2. *Rules → Redirect Rules* → *Create rule* → "Al dominio nuevo":
   - *Custom filter expression*: Hostname equals `tutiendamiga.digital` **or** Hostname equals
     `www.tutiendamiga.digital`.
   - *Then*: *Dynamic*, expresión `concat("https://NUEVO.com", http.request.uri.path)`,
     código **301**, *Preserve query string* activado.
3. **No redirijas** `api.tutiendamiga.digital` (la app vieja hace POST, que no siguen una
   redirección) ni `fotos.tutiendamiga.digital`: déjalos tal como están, DNS only.
4. En Dokploy puedes quitar `tutiendamiga.digital` y `www` del servicio `web` (ya los atiende
   Cloudflare). Deja `api.tutiendamiga.digital` en el servicio `api`.

Comprueba:

```bash
curl -sI https://tutiendamiga.digital/t/mi-tienda | grep -iE "^HTTP|^location"
```

Debe dar `301` con `location: https://NUEVO.com/t/mi-tienda`.

### 3.1 SEO: que Google pase el posicionamiento al dominio nuevo

El SEO de la web no se pierde del todo si se hace bien:

- **Redirecciones permanentes (301)** del dominio viejo al nuevo, **página por página**:
  `tutiendamiga.digital/x` → `NUEVO.com/x`. La regla del punto 2 ya conserva la ruta y la
  query. No redirijas todo a la portada: Google lo toma como páginas que desaparecieron.
- **En Google Search Console, usa la herramienta "Cambio de dirección"**, que le avisa a
  Google que te mudaste:
  1. Agrega y verifica `NUEVO.com` como propiedad de **dominio** (registro TXT en Cloudflare).
  2. El viejo (`tutiendamiga.digital`) también tiene que estar verificado.
  3. En la propiedad vieja: *Configuración* → *Cambio de dirección* → elige `NUEVO.com` →
     *Validar y actualizar*. Si avisa de páginas sin redirigir, arregla la regla de 301
     antes.
  4. Envía el sitemap del dominio nuevo (`https://NUEVO.com/sitemap.xml`) en la propiedad
     nueva.
- **Mantén las redirecciones al menos 6 meses, mejor un año.** Es otra razón para renovar el
  dominio viejo.

Lo normal es una baja temporal de algunas semanas en las búsquedas, y después Google pasa el
posicionamiento al nuevo.

### 3.2 Fuera del sistema

Actualiza también lo que está fuera del sistema:
- Google Play Console: sitio web, correo de contacto y política de privacidad.
- Redes sociales, Google Business, tarjetas, firmas de correo, videos promo.

---

## Fase 4 — Limpieza (meses después)

Cuando ya nadie use lo viejo (por ejemplo, 6 meses y los registros de Dokploy no muestran
tráfico en `api.tutiendamiga.digital`). **La redirección del dominio viejo (Fase 3) no se
quita:** sigue mientras lo renueves, por el SEO y los enlaces compartidos.

- Dokploy: quitar `api.tutiendamiga.digital`.
- Google Cloud: quitar el origen y el redirect viejos.
- Brevo: quitar el dominio y el remitente viejos.

**Renueva el dominio viejo al menos un año más** aunque ya no se use: si lo compra otra
persona, recibe el tráfico de los enlaces viejos. Y si no hiciste 1.2, nunca lo dejes vencer:
las fotos de R2 viven en `fotos.tutiendamiga.digital`.

## Problemas frecuentes

| Síntoma | Causa | Arreglo |
|---|---|---|
| Google dice `redirect_uri_mismatch` | Falta `https://NUEVO.com/auth/v1/callback` en el cliente OAuth | 0.3 |
| Los correos no llegan o van a spam | Dominio nuevo sin verificar en Brevo, o remitente no agregado | 0.2 |
| La web no carga, certificado inválido | El dominio no está en Dokploy, o el DNS tiene la nube naranja | 0.1 (gris) y 0.4 |
| La web dice "Failed to fetch" / error de CORS | `CORS_ALLOWED_ORIGINS` o `FRONTEND_URL` puestos a mano con el dominio viejo | 1.1 |
| Las fotos de R2 no se ven en la web | Cambiaste `R2_PUBLIC_URL` sin 1.2, o la web no se reconstruyó | 1.2 y 1.3 |
| El celular no conecta | La app nueva apunta a `api.NUEVO.com` y ese dominio no está en el servicio `api` | 0.4 |
| La app vieja no conecta | Se quitó o redirigió `api.tutiendamiga.digital` | Fase 3, punto 3 |
| Las visitas desde Google bajaron mucho y no se recuperan | Redirección a la portada en vez de página por página, o falta "Cambio de dirección" | 3.1 |
| En la web todos tienen que volver a entrar | Normal: las cookies son de cada dominio (una sola vez) | 2.3 |
