# Fotos en Cloudflare R2: lo que hay que hacer en Cloudflare

Guía paso a paso para dejar listo R2 antes de desplegar el PR que lo usa (#123). Mientras ese
PR no esté desplegado, nada de esto cambia la app: las fotos siguen yendo a Cloudinary.

Ejemplo en toda la guía: el dominio es `tutiendamiga.digital` y las fotos se sirven desde
`fotos.tutiendamiga.digital`. Cámbialo por el tuyo si es otro.

> Los menús de Cloudflare cambian de nombre seguido. Si algo no está donde dice la guía,
> búscalo por el nombre del paso en el buscador del panel.

## Resumen

| # | Paso | Dónde | Tiempo |
|---|---|---|---|
| 1 | Que el dominio use los DNS de Cloudflare | Cloudflare + donde compraste el dominio | 15 min + espera |
| 2 | Activar R2 | Cloudflare → R2 | 5 min |
| 3 | Crear el bucket de fotos | R2 → Create bucket | 2 min |
| 4 | Conectar `fotos.tu-dominio` al bucket | Bucket → Settings → Custom Domains | 5 min + espera |
| 5 | Regla de caché | Dominio → Caching → Cache Rules | 5 min |
| 6 | Llave de acceso solo para ese bucket | R2 → Manage API tokens | 5 min |
| 7 | Probar | Navegador o `curl` | 5 min |
| 8 | Aviso de gastos | Cloudflare → Notifications | 3 min |
| 9 | Variables en Dokploy (con #123 desplegado) | Dokploy | 5 min |

---

## 1. Que el dominio use los DNS de Cloudflare

Para conectar `fotos.tu-dominio` a R2, el dominio tiene que estar manejado por Cloudflare.
Es gratis y la web sigue en tu VPS: solo cambia quién responde los DNS.

**Si el dominio ya está en Cloudflare** (lo ves en *Websites* / *Domains*), salta al paso 2.

Si no:

1. Entra a <https://dash.cloudflare.com> y crea la cuenta si no la tienes.
2. *Add a domain* (o *Add site*) → escribe `tutiendamiga.digital` → elige el plan **Free**.
3. Cloudflare copia los registros DNS que encuentra. **Revísalos uno por uno antes de seguir**
   y compáralos con los del panel donde están hoy:
   - Los `A` / `AAAA` que apuntan al VPS (la web, `@`, `www`, `app`, lo que uses).
   - El correo: `MX`, `TXT` de SPF, `TXT` de DKIM (`algo._domainkey`) y `_dmarc`.
     **Si falta uno, agrégalo a mano**: sin ellos dejan de llegar los correos de la app.
   - Cualquier otro `CNAME` o `TXT` (verificaciones de Google, etc.).
4. **Deja los registros del VPS en "DNS only"** (nube gris), no en "Proxied" (nube
   naranja). Dokploy/Traefik saca el certificado HTTPS por su cuenta y con la nube naranja
   puede fallar. La nube naranja solo se usa para `fotos.`, y esa la crea Cloudflare en el
   paso 4.
5. Cloudflare te muestra **dos nameservers** (por ejemplo `xxx.ns.cloudflare.com`).
   Ve a donde compraste el dominio → *Nameservers* / *DNS* → cambia los actuales por esos dos.
6. Espera el correo "your domain is now active" (de minutos a unas horas, rara vez 24 h).
   Mientras tanto la app sigue funcionando con los DNS viejos.
7. Cuando esté activo, abre la web, entra con una cuenta y manda un correo de prueba
   (por ejemplo "Olvidé mi contraseña" con tu correo) para confirmar que todo sigue igual.

## 2. Activar R2

1. En el menú: *Storage & databases* → **R2 Object Storage** (o solo *R2*).
2. *Purchase R2* / *Enable R2*. Cloudflare pide una **tarjeta** aunque uses solo lo gratis.
3. Lo gratis, cada mes:
   - 10 GB guardados;
   - 1 millón de escrituras (subir, borrar, listar: "Class A");
   - 10 millones de lecturas ("Class B");
   - **la transferencia (salida) no se cobra nunca.**

   Con la regla de caché del paso 5 casi todas las vistas de fotos salen de la caché de
   Cloudflare y no cuentan como lecturas de R2.

## 3. Crear el bucket de fotos

1. R2 → **Create bucket**.
2. Nombre: `tutiendamiga-fotos` (minúsculas, números y guiones; no se puede cambiar).
3. *Location*: **Automatic**. *Default storage class*: **Standard** (no "Infrequent Access":
   ese cobra cada lectura).
4. *Create bucket*.

**Un bucket solo para fotos.** Si ya usas R2 para los backups de la base
(`BACKUP_S3_BUCKET`), ese bucket queda aparte y **nunca** se hace público.

## 4. Conectar `fotos.tu-dominio` al bucket

1. Abre el bucket → **Settings** → *Custom Domains* → **Connect Domain**.
2. Escribe `fotos.tutiendamiga.digital` → *Continue* → *Connect domain*.
3. Cloudflare crea solo el registro DNS (con nube naranja) y el certificado. Espera a que
   diga **Active** (unos minutos).
4. En la misma pantalla, **Public Development URL (`r2.dev`)**: déjala **desactivada**.
   Tiene límite de uso y no pasa por la caché; no sirve para producción.

## 5. Regla de caché

Cada foto que sube la app tiene un nombre único (lleva la fecha y hora), así que nunca
cambia: se puede guardar en caché por un año sin riesgo de ver una foto vieja.

1. Entra al dominio `tutiendamiga.digital` → **Caching** → **Cache Rules** → *Create rule*.
2. Nombre: `Fotos R2`.
3. *If incoming requests match*: **Custom filter expression** →
   *Field* `Hostname` · *Operator* `equals` · *Value* `fotos.tutiendamiga.digital`.
4. *Cache eligibility*: **Eligible for cache**.
5. *Edge TTL*: **Ignore cache-control header and use this TTL** → **1 year**
   (o el máximo que ofrezca).
6. *Browser TTL*: **Override origin and use this TTL** → **1 year**.
7. *Deploy*.

Opcional y gratis: *Caching* → *Tiered Cache* → activar **Smart Tiered Caching**. Así
otras ciudades se sirven desde la caché de Cloudflare en vez de ir a R2.

No hace falta configurar CORS: la web y la app muestran las fotos con `<img>` / `Image`,
que no lo necesitan.

## 6. Llave de acceso solo para ese bucket

La API sube y borra fotos con esta llave. Que solo sirva para el bucket de fotos.

1. R2 → **Manage API tokens** (arriba a la derecha en la página de R2) →
   **Create Account API token** (si solo ves *User API token*, sirve igual).
2. Nombre: `inventory-api-fotos`.
3. *Permissions*: **Object Read & Write**.
4. *Specify bucket(s)*: **Apply to specific buckets only** → `tutiendamiga-fotos`.
5. *TTL*: **Forever**. *Client IP filtering*: déjalo vacío (o pon la IP pública del VPS si
   quieres que solo funcione desde ahí).
6. *Create API Token*. Cloudflare muestra **una sola vez**:
   - **Access Key ID**;
   - **Secret Access Key**;
   - el endpoint S3: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.

   Guárdalos en tu gestor de contraseñas. **No los pegues en el chat, en el repositorio
   ni en un archivo `.env` que se suba a git.** Si se pierde el secreto, borra el token y
   crea otro.

## 7. Probar

1. En el bucket → *Objects* → **Upload** → sube una foto cualquiera, por ejemplo `prueba.jpg`.
2. Ábrela en el navegador: `https://fotos.tutiendamiga.digital/prueba.jpg`. Se tiene que ver.
3. En una terminal, pídela dos veces y mira la caché:

   ```bash
   curl -sI https://fotos.tutiendamiga.digital/prueba.jpg | grep -i -E "^HTTP|cf-cache-status|cache-control"
   ```

   La primera vez dice `cf-cache-status: MISS`; la segunda **`HIT`**. Si dice `DYNAMIC`,
   la regla del paso 5 no se está aplicando: revisa el hostname.
4. Borra `prueba.jpg` del bucket.

## 8. Aviso de gastos

1. Cloudflare → **Notifications** (o *Account Home* → *Notifications*) → *Add*.
2. Busca **Usage Based Billing** (o *Billing*) y crea el aviso para R2, por ejemplo cuando
   pase de los 10 GB guardados o de lo gratis en operaciones.
3. Que te llegue al correo.

## 9. Variables en Dokploy (con el PR #123 desplegado)

Se agregan en Dokploy → servicio de la app → *Environment*. Antes de desplegar #123 no hacen
nada: la API de hoy no las lee. Todas son opcionales; sin ellas todo sigue en Cloudinary.

| Variable | Valor | Secreto |
|---|---|---|
| `R2_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (el endpoint S3 del paso 6) | no |
| `R2_BUCKET` | `tutiendamiga-fotos` | no |
| `R2_ACCESS_KEY_ID` | la *Access Key ID* del paso 6 | **sí** |
| `R2_SECRET_ACCESS_KEY` | la *Secret Access Key* del paso 6 | **sí** |
| `R2_PUBLIC_URL` | `https://fotos.tutiendamiga.digital` (con `https://`, sin `/` al final) | no |
| `PHOTO_PROVIDER_DEFAULT` | `cloudinary` o `r2` (texto, no `true`/`false`) | no |

### `PHOTO_PROVIDER_DEFAULT`

| Valor | Qué hace |
|---|---|
| `cloudinary` (o sin poner) | Las fotos de las tiendas **nuevas** van a Cloudinary. |
| `r2` | Las fotos de las tiendas **nuevas** van a R2. |

- Solo vale para las tiendas que **no tienen una elección propia**. Las que existían antes de
  #123 quedan fijas en `cloudinary` (migración 074): esta variable no las cambia.
- `r2` solo funciona si están las cinco `R2_*`. Si falta alguna, las fotos van a Cloudinary
  (la app no falla y lo deja en el log).
- Cualquier otro valor (`true`, `1`, `s3`…) hace que la API **no arranque**, para que un
  error de escritura no pase de largo. Mayúsculas o minúsculas da igual.

### La web

No hay que agregar nada para la web: `docker-compose.yml` le pasa `R2_PUBLIC_URL` como
`NEXT_PUBLIC_PHOTOS_URL` al construirla, y la web deja cargar imágenes de ese dominio.
**Si cambias `R2_PUBLIC_URL`, vuelve a construir la web** (queda grabado en el build).

### Orden recomendado

1. Desplegar con las cinco `R2_*` y `PHOTO_PROVIDER_DEFAULT=cloudinary`: no cambia nada para nadie.
2. Plataforma → una tienda de prueba → *Plan y funciones* → **Fotos** → *Cambiar* → Cloudflare R2.
3. Subir una foto en esa tienda y verla en la web y en la app. Su dirección empieza con
   `https://fotos.tutiendamiga.digital/…/large.webp`.
4. Si todo se ve bien, `PHOTO_PROVIDER_DEFAULT=r2` para que las tiendas nuevas usen R2.

Qué pasa con cada tienda:

- Cambiar una tienda en *Plataforma* solo afecta a sus fotos **nuevas**. Las que ya tenía se
  siguen viendo (la app sabe dónde está cada una por su dirección) y se borran donde están.
- Para mover también las que ya tiene: `docs/despliegue/mover-fotos-de-tienda.md` (PR #124).

## Checklist

- [ ] El dominio está activo en Cloudflare y los correos de la app siguen llegando.
- [ ] Los registros del VPS están en "DNS only".
- [ ] Existe el bucket `tutiendamiga-fotos` (Standard), separado del de backups.
- [ ] `fotos.tutiendamiga.digital` está **Active** y `r2.dev` desactivado.
- [ ] La regla de caché da `cf-cache-status: HIT` en la segunda petición.
- [ ] La llave es *Object Read & Write* solo para ese bucket y está en tu gestor de contraseñas.
- [ ] Hay un aviso de gastos.
- [ ] (Con #123 desplegado) Variables cargadas en Dokploy, `PHOTO_PROVIDER_DEFAULT=cloudinary`, y una
      tienda de prueba en R2 con una foto que se ve en la web y en la app.
