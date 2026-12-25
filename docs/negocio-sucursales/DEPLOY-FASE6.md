# Deploy de la Fase 6 (6a → 6b → 6c) con vuelta atrás

Merge a `main` = deploy automático en Dokploy. **Un PR a la vez**, verificando entre cada
uno. Todos los comandos van **en el servidor** (`ssh root@<servidor>`) salvo los `scp`, que van
en tu máquina. Se usan los nombres exactos de los contenedores (no variables, para que
funcionen en cualquier terminal):

| Contenedor | Nombre |
|---|---|
| API | `inventory-app-inventory-app-qielwu-api-1` |
| Base | `inventory-app-inventory-app-qielwu-inventory-db-1` |

Para confirmar los nombres: `docker ps --format '{{.Names}}' | grep qielwu`

**No borrar** de Dokploy `STOCK_READ_SOURCE`, `MEMBERSHIP_READ_SOURCE`,
`MULTI_BRANCH_RELEASED` hasta la 6d (el código anterior las necesita si se vuelve atrás).

## Verificación (después de cada deploy)

Versión de la base:

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 alembic current
```

Conciliación de stock (tiene que decir `"problems": 0`):

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.reconcile_stock | grep '"problems"'
```

Conciliación de personas (tiene que decir `"problems": 0`):

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.reconcile_memberships | grep '"problems"'
```

Errores en los logs de los últimos 10 minutos (lo normal es que no muestre nada):

```bash
docker logs --since 10m inventory-app-inventory-app-qielwu-api-1 2>&1 | grep -iE "error|traceback|no cuadra" | tail -20
```

Si una conciliación no da 0, ver el detalle completo:

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 python -m scripts.reconcile_stock
```

Y en la app (web y celular): entrar, ver productos con su stock, una venta chica, un ajuste
+1/−1, ver Personas.

## Marcar la imagen (antes de cada merge)

Guarda la imagen que corre ahora con un nombre, por si hay que volver a ella. Cambia la
etiqueta en cada paso (`pre-6b`, `pre-6c`):

```bash
docker tag $(docker inspect --format '{{.Config.Image}}' inventory-app-inventory-app-qielwu-api-1) inventory-api:pre-6b
```

(Se usa el nombre de la imagen, `{{.Config.Image}}`: el id que da `{{.Image}}` no siempre se
puede etiquetar en este servidor.)

Ver las etiquetas guardadas:

```bash
docker images inventory-api
```

## 1. PR #62 (6a: stock) — ✅ mergeado el 25-dic

- Verificación: `alembic current` = **067**, conciliaciones en 0.
- **Vuelta atrás:** revertir el merge en GitHub (botón *Revert* en el PR y mergear ese
  revert). No hace falta tocar la base: la 067 mantiene `products.stock` al día.

## 2. PR #63 (6b: personas) — ✅ mergeado el 25-dic

1. Verificación de la 6a en 0 (arriba) y marcar la imagen como `inventory-api:pre-6b`.
2. Merge de #63 → esperar el deploy.
3. Verificación: `alembic current` = **068**, conciliaciones en 0.

- **Vuelta atrás:** revertir el merge de #63. Sin tocar la base.

## 3. PR #64 (6c: borrar columnas, migración 069)

1. Verificación de la 6b en 0 (arriba) y marcar la imagen como `inventory-api:pre-6c`
   (opcional):

   ```bash
   docker tag $(docker inspect --format '{{.Config.Image}}' inventory-app-inventory-app-qielwu-api-1) inventory-api:pre-6c
   ```

2. **Backup justo antes del merge** — ✅ hecho el 25-dic (`backup-antes-6c-2026-12-25-1359.dump`,
   382K, en el servidor y en `~/backups/`; ensayado: 068 → 069 → 068 → 069, todo cuadra):

   ```bash
   docker exec inventory-app-inventory-app-qielwu-inventory-db-1 pg_dump -U postgres -d postgres -Fc > ~/backup-antes-6c-$(date +%F-%H%M).dump
   ```

   Que pese ~380K o más y se pueda leer (tiene que mostrar `; Archive created at ...`):

   ```bash
   ls -lh ~/backup-antes-6c-*.dump
   ```

   ```bash
   docker exec -i inventory-app-inventory-app-qielwu-inventory-db-1 pg_restore -l < $(ls -t ~/backup-antes-6c-*.dump | head -1) | head -3
   ```

   Copiarlo a tu máquina (en tu máquina):

   ```bash
   scp root@<servidor>:~/backup-antes-6c-*.dump ~/backups/
   ```

3. Merge de #64 → esperar el deploy.
4. Verificación: `alembic current` = **069**, conciliaciones en 0. Ahora las revisiones se
   llaman `account_without_membership`, `non_owner_without_branch`,
   `store_without_active_owner` (personas) y `missing_primary_row`, `store_without_primary`,
   `row_of_other_store`, `batches_over_branch_stock` (stock).

**Si la 069 aborta** (en los logs `069: no cuadra` o `lock timeout`): no borró nada, pero el
contenedor nuevo no arranca y la API queda caída. **Revertir el merge de #64 de inmediato**
(la base sigue en 068, no hay nada que bajar) y pasar ese log.

### Vuelta atrás de la 6c (ya migrada a 069), en este orden

1. **Bajar la base con la API nueva** (la que tiene la 069):

   ```bash
   docker exec inventory-app-inventory-app-qielwu-api-1 alembic downgrade 068
   ```

   ```bash
   docker exec inventory-app-inventory-app-qielwu-api-1 alembic current
   ```

   Tiene que decir 068. Recrea las columnas con los datos de ese momento y los 4 triggers;
   si no cuadra, aborta sin cambiar nada.
2. Revertir el merge de #64 en GitHub.
3. Verificación de arriba (con los nombres de la 6b).

**No** revertir el merge sin el paso 1: con la base en 069 el código anterior no encuentra
`products.stock` ni `users.store_id`.

Último recurso (si todo lo anterior falla): restaurar `~/backup-antes-6c-*.dump` (se pierde
lo vendido desde el backup).

## Qué se ensayó en local antes

- El backup de producción del 25-dic (versión 066) → 069 en 0.7 s y la vuelta atrás
  069 → 068 → 069: todo cuadra, conciliaciones en 0.
- La base local en 069, `alembic downgrade 068` y la imagen de `main` (el código anterior a
  la 6a) arrancando contra ella: vende, ajusta, sincroniza; conciliaciones en 0.
- El backup de antes de la 6c (25-dic 13:59, versión 068) → 069 en 0.7 s y la vuelta atrás
  069 → 068 → 069: todo cuadra; 64 productos y 4 personas, con sus copias `legacy_*`.
