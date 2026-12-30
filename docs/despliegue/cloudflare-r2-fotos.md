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
| 1 | Que el dominio use los DNS de Cloudflare | Cloudflare + donde compraste el dominio (Hostinger) | 20 min + espera |
| 2 | Activar R2 | Cloudflare → R2 | 5 min |
| 3 | Crear el bucket de fotos | R2 → Create bucket | 2 min |
| 4 | Conectar `fotos.tu-dominio` al bucket | Bucket → Settings → Custom Domains | 5 min + espera |
| 5 | Regla de caché | Dominio → Caching → Cache Rules | 5 min |
| 6 | Llave de acceso solo para ese bucket | R2 → Manage API tokens → Account API Tokens | 5 min |
| 7 | Probar | Navegador o `curl` | 5 min |
| 8 | Avisos de gastos | Account settings → Alerts | 5 min |
| 9 | Variables en Dokploy (con #123 desplegado) | Dokploy | 5 min |

---

## 1. Que el dominio use los DNS de Cloudflare

Para conectar `fotos.tu-dominio` a R2, el dominio tiene que estar manejado por Cloudflare.
Es gratis, el dominio **sigue registrado donde lo compraste** (por ejemplo Hostinger) y la web
sigue en tu VPS: solo cambia quién responde los DNS.

**Si el dominio ya está en Cloudflare** (lo ves en *Domains*), salta al paso 2.

### 1.1 Antes de empezar, donde compraste el dominio

- **DNSSEC apagado.** En Hostinger: *Dominios → tu dominio → DNS / Nameservers → DNSSEC*.
  Si ves una fila con un *Key Tag*, bórrala. Si solo ves el formulario vacío (Key Tag,
  Algorithm, Digest…), ya está apagado: **no llenes nada**. Con DNSSEC prendido, al cambiar
  los nameservers el dominio deja de funcionar.
- Anota los registros que tienes hoy (una captura del panel de DNS sirve).

### 1.2 Agregar el dominio en Cloudflare

1. <https://dash.cloudflare.com> → crea la cuenta si no la tienes.
2. *Domains* → **Add a domain** → `tutiendamiga.digital` → plan **Free**.
3. Cloudflare copia los registros DNS que encuentra. **Compáralos con tu captura**:
   - Los `A` que apuntan al VPS: `@`, `www`, `api` (y `app` u otros si los usas).
   - Correo: los `CNAME` de DKIM (`brevo1._domainkey`, `brevo2._domainkey`), el `TXT` de
     `_dmarc`, el `TXT` de verificación (`brevo-code:…`). Si usas SPF (`TXT v=spf1…`) o
     recibes correo en el dominio (`MX`), también tienen que estar.
   - Cualquier otro `CNAME`, `TXT` o `CAA`. Si hay `CAA`, tiene que permitir
     `letsencrypt.org` (Dokploy saca los certificados con Let's Encrypt).
   - Si falta uno, agrégalo a mano con **Add record**.
4. **Si ya existe un registro `fotos`** (por ejemplo un `A` al VPS), **bórralo**: si no, el
   paso 4 no puede conectar `fotos.` al bucket.
5. **Cambia todos a "DNS only" (nube gris).** Cloudflare los importa en **Proxied** (nube
   naranja). En cada uno: *Edit* → apaga *Proxy status* → *Save*.
   - Los `A` del VPS: con naranja, Dokploy/Traefik puede fallar al sacar el certificado HTTPS.
   - Los `CNAME` de DKIM: con naranja **falla la firma de los correos** (invitaciones,
     recuperar contraseña) y empiezan a caer en spam o a rebotar.
   - Los `TXT` no tienen nube: quedan "DNS only" solos.
   - El único que va en naranja es `fotos`, y ese lo crea Cloudflare en el paso 4.
6. **Continue to activation**. Cloudflare muestra **dos nameservers**
   (algo como `xxx.ns.cloudflare.com`).

### 1.3 Cambiar los nameservers

1. En Hostinger: *Dominios → tu dominio → DNS / Nameservers* → **Change nameservers** →
   *Use custom nameservers* → pega los dos de Cloudflare → guardar.
2. Espera el correo de Cloudflare **"your domain is now active"** (de minutos a unas horas).
   Mientras tanto la app sigue funcionando con los DNS de antes.
3. Para ver si ya cambió:

   ```bash
   dig NS tutiendamiga.digital +short
   ```

   Cuando responda los dos `…ns.cloudflare.com`, ya está.
4. **Probar que nada se rompió:** la web y `api.` abren con candado, puedes entrar con tu
   cuenta, y el correo de "Olvidé mi contraseña" llega a la bandeja (no a spam).

**Los registros que quedan en Hostinger no se borran:** ya nadie los consulta y sirven de plan
B (si algo falla, vuelves a poner los nameservers de Hostinger y todo queda como antes).
**Desde ahora, cualquier cambio de DNS se hace en Cloudflare.** Hostinger puede mostrar un
aviso de que el dominio no apunta a ellos: es normal.

Opcional, más adelante: DNSSEC desde Cloudflare (*DNS → Settings → Enable DNSSEC*); te da
los datos para pegar en la pantalla de DNSSEC de Hostinger.

## 2. Activar R2

1. Menú: *Storage & databases* → **R2 Object Storage**.
2. *Purchase R2* / *Enable R2*. Pide una **tarjeta** aunque uses solo lo gratis. En
   *Billing* aparece como **"R2 Paid"**: es pago por uso, **$0 fijos**.
3. Lo gratis, cada mes:
   - 10 GB guardados;
   - 1 millón de escrituras (subir, listar: "Class A"; **borrar es gratis**);
   - 10 millones de lecturas ("Class B");
   - **la transferencia (salida) no se cobra nunca.**

   Con la regla de caché del paso 5 casi todas las vistas salen de la caché de Cloudflare y
   no cuentan como lecturas de R2.
4. **No hace falta "Workers Paid"** ($5/mes): no lo uses para esto.

## 3. Crear el bucket de fotos

1. R2 → **Create bucket**.
2. Nombre: `tutiendamiga-fotos` (minúsculas, números y guiones; no se puede cambiar).
3. *Location*: **Automatic** (puede quedar en otra región, por ejemplo Eastern North America:
   está bien, las fotos se sirven desde la caché más cercana a cada cliente).
   *Default storage class*: **Standard** (no "Infrequent Access": cobra cada lectura).
4. *Create bucket*.

**Un bucket solo para fotos.** Si ya usas R2 para los backups de la base
(`BACKUP_S3_BUCKET`), ese bucket queda aparte y **nunca** se hace público.

## 4. Conectar `fotos.tu-dominio` al bucket

1. Abre el bucket → **Settings** → *Custom Domains* → **Add** / *Connect Domain*.
2. *Domain*: `fotos.tutiendamiga.digital`.
3. *Minimum TLS version*: **TLS 1.2** (1.0 y 1.1 son inseguras; 1.3 dejaría sin fotos a
   algunos teléfonos viejos).
4. *Continue* → *Connect domain*. Cloudflare crea el registro DNS (en naranja, así debe
   quedar) y el certificado. *Status* pasa de **Initializing** a **Active** (5–30 min).
5. **Public Development URL (r2.dev):** tiene que decir *"…is disabled for this bucket"*.
   **No toques "Enable".** Tiene límite de uso y no pasa por la caché.
6. El resto de *Settings* se deja como viene:
   - *CORS Policy* vacía: no hace falta (la web y la app usan `<img>` / `Image`).
   - *Object Lifecycle Rules*: solo la **Default Multipart Abort Rule** (limpia subidas a
     medias). **Nunca agregues una regla de expiración: borraría fotos de los clientes.**
   - *Bucket Lock*, *Event Notifications*, *Data Access Logs*, *Local Uploads*,
     *On Demand Migration*, *Basin Catalog*: apagados.
   - *Danger Zone*: no tocar.

Anota la **S3 API** que muestra *General*:
`https://<ACCOUNT_ID>.r2.cloudflarestorage.com/tutiendamiga-fotos`. Para `R2_ENDPOINT` se usa
**sin** el `/tutiendamiga-fotos` del final.

## 5. Regla de caché

Cada foto que sube la app tiene un nombre único (lleva la fecha y hora), así que nunca
cambia: se puede guardar en caché por un año sin riesgo de ver una foto vieja.

1. *Domains* → **tutiendamiga.digital** → menú izquierdo **Caching** → **Cache Rules** →
   **Create rule** (no uses las plantillas de arriba).
2. *Rule name*: `Fotos R2`.
3. *If incoming requests match…*: **Custom filter expression** →
   *Field* **Hostname** · *Operator* **equals** · *Value* `fotos.tutiendamiga.digital`.
   La vista previa tiene que decir `(http.host eq "fotos.tutiendamiga.digital")`.
4. *Then… Cache eligibility*: **Eligible for cache**.
5. **Edge TTL** → **+ Add setting** → *Ignore cache-control header and use this TTL* →
   **1 year** (o el máximo).
6. **Browser TTL** → **+ Add setting** → *Override origin and use this TTL* → **1 year**.
7. Lo demás (Cache key, Vary, Origin range requests, Caching on port, Serve stale, ETags,
   Origin error page) **sin agregar**.
8. Abajo debe decir *Rule validation passed* → **Deploy** (no *Save as Draft*: un borrador
   no se aplica).

Opcional y gratis: *Caching* → **Tiered Cache** → **Smart Tiered Caching** → *Save*.

## 6. Llave de acceso solo para ese bucket

La API sube y borra fotos con esta llave. Que solo sirva para el bucket de fotos.

1. *Storage & databases* → **R2 Object Storage** (la página general, con la lista de
   buckets) → **Manage API tokens** (a veces dentro del botón **{} API**).
2. Hay dos tipos: usa **Account API Tokens** → **Create Account API token**. (El
   *User API Token* va atado a tu usuario personal; sirve, pero es la segunda opción.)
   **Solo hace falta uno.**
3. Llénalo así:
   - *Token name*: `inventory-api-fotos`
   - *Permissions*: **Object Read & Write** (no *Admin*: la API no necesita borrar buckets
     ni cambiar su configuración)
   - *Specify bucket(s)*: **Apply to specific buckets only** → `tutiendamiga-fotos`
   - *TTL*: **Forever**
   - *Client IP Address Filtering*: vacío
4. **Create Account API Token**. Se muestra **una sola vez**:
   - **Access Key ID** → `R2_ACCESS_KEY_ID`
   - **Secret Access Key** → `R2_SECRET_ACCESS_KEY`
   - *Token value*: la app no lo usa; guárdalo igual.

   Guárdalos en tu gestor de contraseñas. **No los pegues en un chat, en el repositorio ni
   en un `.env` que se suba a git.** Si se pierde el secreto, borra el token y crea otro.

## 7. Probar

1. Bucket → **Objects** → **Upload** → una imagen cualquiera llamada `prueba.jpg`.
2. Ábrela en el navegador: `https://fotos.tutiendamiga.digital/prueba.jpg`. Se tiene que ver.
3. En una terminal, pídela **dos veces** (es un pedido normal, como el del navegador):

   ```bash
   curl -s -o /dev/null -D - https://fotos.tutiendamiga.digital/prueba.jpg | grep -i -E "^HTTP|cf-cache-status|^age|cache-control"
   ```

   La primera puede decir `MISS`; la segunda **`cf-cache-status: HIT`**, con
   `cache-control: max-age=31536000` (el Browser TTL de 1 año) y un `age:` que va subiendo.

   - **No uses `curl -I`**: pide solo los encabezados (HEAD) y Cloudflare responde
     `DYNAMIC` aunque la regla esté bien.
   - `DYNAMIC` con el comando de arriba: la regla del paso 5 no se aplica (¿quedó como
     borrador? ¿el hostname está bien escrito?).
   - `404`: revisa el nombre del archivo. Error de certificado: el dominio todavía no está
     *Active*.
4. Borra `prueba.jpg` (Objects → márcala → *Delete*). Puede seguir viéndose un rato desde la
   caché: es normal.

## 8. Avisos de gastos

Los avisos **solo mandan un correo**: no frenan cobros ni apagan nada (Cloudflare no tiene un
tope que corte el servicio).

1. Ícono de tu cuenta → *Account settings* → **Alerts** (o *Notifications*).
2. **Billing budget alert** (Cloudflare crea uno solo, "Default budget alert"): ábrelo y
   pon *Budget (USD)* en **1**. Avisa cuando la factura del mes llegue a $1; no cobra nada.
3. **Usage Based Billing** → producto **R2**, al 80 % de lo gratis, para enterarte antes de
   pagar:

   | Alerta | Umbral | Nombre sugerido |
   |---|---|---|
   | Almacenamiento | **8** GB | `R2 fotos - espacio 80%` |
   | Class A (escrituras) | **800000** | `R2 fotos - escrituras 80%` |
   | Class B (lecturas) | **8000000** | `R2 fotos - lecturas 80%` |

   Escribe los números sin puntos ni comas. Como referencia: cada foto son 3 archivos
   (~70–150 KB en total), así que 8 GB son ~55.000–110.000 fotos y 800.000 escrituras son
   ~266.000 fotos subidas en un mes.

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

- [ ] DNSSEC apagado en Hostinger antes de cambiar los nameservers.
- [ ] El dominio está activo en Cloudflare (`dig NS` responde los de Cloudflare).
- [ ] Todos los registros en "DNS only", incluidos los `CNAME` de DKIM; sin registro `fotos` viejo.
- [ ] La web, `api.` y el login funcionan; el correo de "Olvidé mi contraseña" llega a la bandeja.
- [ ] Existe el bucket `tutiendamiga-fotos` (Standard), separado del de backups, sin reglas de expiración.
- [ ] `fotos.tutiendamiga.digital` está **Active** (TLS 1.2) y `r2.dev` desactivado.
- [ ] La regla de caché está desplegada y el `curl` (GET) da `cf-cache-status: HIT`.
- [ ] Hay un Account API token *Object Read & Write* solo para ese bucket, guardado en tu gestor de contraseñas.
- [ ] Budget alert en $1 y avisos de uso de R2 al 80 %.
- [ ] (Con #123 desplegado) Variables cargadas en Dokploy, `PHOTO_PROVIDER_DEFAULT=cloudinary`, y una
      tienda de prueba en R2 con una foto que se ve en la web y en la app.
