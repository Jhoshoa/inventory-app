# Mover las fotos de una tienda (Cloudinary ↔ Cloudflare R2)

Guía para pasar una tienda que ya tiene fotos en Cloudinary a R2 (o devolverla). Requiere
#123 y #124 desplegados y las variables `R2_*` cargadas (ver `cloudflare-r2-fotos.md`).

## Qué opción usar

| Quiero… | Cómo | Toca las fotos que ya tiene |
|---|---|---|
| Que solo las fotos **nuevas** vayan a R2 | Plataforma → la tienda → *Plan y funciones* → **Fotos** → *Cambiar* | No: se siguen viendo donde están |
| Que **todas** queden en R2 | El script de esta guía | Sí: las copia a R2 y borra las de Cloudinary |

Una tienda puede quedar mezclada (fotos viejas en Cloudinary, nuevas en R2) sin problema: cada
foto se ve desde donde está. El script solo sirve para dejar todo en un lugar, por ejemplo para
liberar espacio o ancho de banda de Cloudinary.

## Qué hace el script

```
python -m scripts.move_store_photos --store <id-de-la-tienda> --to r2|cloudinary [--dry-run] [--concurrency 4]
```

1. Revisa que la tienda exista y que el destino esté configurado (R2 necesita las 5 `R2_*`).
2. **Fija la tienda en el destino** (lo mismo que el botón de Plataforma), así las fotos que
   suban mientras corre ya van ahí.
3. Busca las fotos de la tienda: las de **productos activos**, el **logo**, el **banner** y el
   **QR de pago** del catálogo.
4. Por cada foto que no esté en el destino:
   1. la descarga;
   2. la sube al destino con un nombre nuevo (en R2 arma las 3 versiones: thumb, card, large);
   3. cambia la dirección en la base **solo si nadie la cambió mientras** (si la cambiaron, deja
      la que pusieron y borra la copia);
   4. al producto le suma `version` y `updated_at`, así la app la baja en su próxima sincronización;
   5. recién entonces **borra la vieja** del lugar de origen.
5. Imprime un resumen en JSON.

Garantías:

- **Si una foto falla, se queda donde estaba** (sigue viéndose) y el script sigue con las demás.
- **Se puede correr las veces que quieras**: las que ya están en el destino se saltan. Si se
  corta (se cae la conexión, reinician el contenedor), vuelve a correrlo y termina lo que falta.
- **No toca** direcciones externas (por ejemplo un logo puesto como enlace de otra web) ni
  fotos de otra tienda.
- **No frena la app**: corre en su propio proceso, 4 fotos a la vez. La API sigue atendiendo normal.
- No imprime datos de personas: solo conteos e ids.

## Paso a paso (por SSH)

### 1. Conseguir el id de la tienda

Opción A, en la web: **Plataforma → Tiendas → la tienda**. El id es la última parte de la
dirección: `https://<tu-dominio>/plataforma/tiendas/`**`3f2a…-…`**.

Opción B, en el servidor (después de conectarte, paso 2):

```bash
docker exec inventory-app-inventory-app-qielwu-inventory-db-1 psql -U postgres -d postgres -Atc "select id, name, photo_provider from stores order by created_at;"
```

`photo_provider`: `cloudinary`, `r2` o vacío (= sigue `PHOTO_PROVIDER_DEFAULT`).

### 2. Conectarte al servidor

```bash
ssh <usuario>@<ip-del-vps>
```

Confirma el nombre del contenedor de la API (debe terminar en `-api-1`):

```bash
docker ps --format '{{.Names}}' | grep api
```

En los comandos de abajo se usa `inventory-app-inventory-app-qielwu-api-1`; si el tuyo es
otro, cámbialo.

> Alternativa sin SSH: Dokploy → el proyecto → servicio **api** → **Terminal**, y ahí corre solo
> la parte `python -m scripts.move_store_photos …` (sin `docker exec …`).

### 3. Ensayo: contar sin cambiar nada

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.move_store_photos --store <id> --to r2 --dry-run
```

Ejemplo de respuesta:

```json
{
 "already_there": 0,
 "changed_meanwhile": 0,
 "dry_run": true,
 "errors": [],
 "failed": 0,
 "failed_ids": [],
 "moved": 0,
 "not_ours": 1,
 "pending": 42,
 "store_id": "…",
 "target": "r2"
}
```

`pending` = cuántas fotos movería. Con `--dry-run` **no descarga, no sube y no cambia nada**
(tampoco fija la tienda).

### 4. Mover

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.move_store_photos --store <id> --to r2
```

Tarda más o menos **1 segundo por foto**, dividido entre las 4 que hace a la vez (100 fotos ≈
30–60 s). No cierres la terminal hasta que imprima el JSON. Si se corta, vuelve a correrlo.

### 5. Revisar el resultado

| Campo | Qué significa | Qué hacer |
|---|---|---|
| `moved` | Fotos que quedaron en el destino | — |
| `already_there` | Ya estaban en el destino (de antes o de una corrida anterior) | — |
| `not_ours` | Direcciones externas o de otra tienda: no se tocan | — |
| `changed_meanwhile` | Alguien cambió o quitó esa foto mientras corría: se respetó su cambio | — |
| `failed` / `failed_ids` / `errors` | No se pudieron mover (siguen viéndose donde estaban); `errors` dice por qué | Vuelve a correr el paso 4 |

Código de salida: `0` todo bien · `1` alguna falló (vuelve a correrlo) · `2` no empezó (tienda
no encontrada o R2 sin configurar): el mensaje dice por qué.

Para comprobar:

1. Corre otra vez el `--dry-run` del paso 3: debe dar `pending: 0`.
2. Abre la tienda en la web y en la app: las fotos se ven igual. Si abres una foto en otra
   pestaña, la dirección empieza con `https://fotos.tutiendamiga.digital/`.
3. En la app, si alguna foto no aparece enseguida: baja la lista para sincronizar.

## Volver a Cloudinary

El mismo comando con `--to cloudinary`:

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.move_store_photos --store <id> --to cloudinary
```

## Recomendaciones

- **Primero una tienda de prueba**, después las reales.
- Para las 2 tiendas que ya existían no hace falta moverlas: en Cloudinary funcionan bien. Muévelas
  solo si quieres liberar Cloudinary.
- Si quieres más velocidad: `--concurrency 8` (máximo 16). Más no siempre es mejor: Cloudinary y
  R2 pueden frenar pedidos si son demasiados a la vez.
- Las fotos de **productos borrados** no se mueven (no se muestran en ningún lado).

## Si algo sale mal

| Mensaje | Causa | Solución |
|---|---|---|
| `{"error": "R2 no está configurado (faltan las variables R2_*)."}` | Falta alguna `R2_*` en Dokploy o no se redesplegó | Revísalas y redespliega la API |
| `{"error": "Tienda no encontrada"}` | El id no es el de una tienda | Revisa el id (paso 1) |
| `failed` > 0 | Una descarga o subida falló: `errors` dice cuál y por qué (`descarga 404`, `R2 respondió 403`…) | Vuelve a correrlo. `descarga 404`: la foto ya no existe en el origen (se puede quitar de ese producto). `R2 respondió 403`: revisa el token |
| `No such container` | El nombre del contenedor cambió | `docker ps --format '{{.Names}}' \| grep api` |
