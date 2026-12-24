# Deploy de la Fase 6 (6a → 6b → 6c) con vuelta atrás

Merge a `main` = deploy automático en Dokploy. Se hace **un PR a la vez**, verificando entre
cada uno. Contenedor de la API: `inventory-app-inventory-app-qielwu-api-1` (abajo `API`).

```bash
API=inventory-app-inventory-app-qielwu-api-1
DB=inventory-app-inventory-app-qielwu-inventory-db-1
```

## 0. Antes de empezar (una vez)

1. Copiar el backup a tu máquina (desde tu máquina):

   ```bash
   scp <servidor>:~/backup-6a.dump ~/backups/
   ```

2. Marcar la imagen que corre hoy, para poder volver a ella sin reconstruir (en el servidor):

   ```bash
   docker tag $(docker inspect --format '{{.Image}}' $API) inventory-api:pre-6a
   ```

3. **No borrar** de Dokploy `STOCK_READ_SOURCE`, `MEMBERSHIP_READ_SOURCE`,
   `MULTI_BRANCH_RELEASED` (el código anterior las necesita si se vuelve atrás; se borran en
   la 6d).

## Verificación después de cada deploy

```bash
docker exec $API alembic current
docker exec $API python -m scripts.reconcile_stock | grep -E '"problems"|_row|_primary|_store|_stock"'
docker exec $API python -m scripts.reconcile_memberships | grep -E '"problems"|"count"'
docker logs --since 10m $API 2>&1 | grep -iE "error|traceback|069:|067:|068:" | tail -20
```

Y en la app (web y celular): entrar, ver productos con su stock, una venta chica, un ajuste
+1/−1, ver Personas. Si algo falla, ir a la vuelta atrás de ese paso.

## 1. PR #62 (6a: stock)

- Merge → esperar el deploy → `alembic current` = **067**, conciliaciones en 0.
- **Vuelta atrás:** revertir el merge en GitHub (o redesplegar `inventory-api:pre-6a`). No
  hace falta bajar la base: la 067 mantiene `products.stock` al día.

Antes del siguiente: `docker tag $(docker inspect --format '{{.Image}}' $API) inventory-api:6a`

## 2. PR #63 (6b: personas)

- Tras el merge de #62, #63 se actualiza solo (contiene la 6a); merge → `alembic current` =
  **068**, conciliaciones en 0 (la de personas incluye `home_store_differs`).
- **Vuelta atrás:** revertir el merge (o redesplegar `inventory-api:6a`). Sin bajar la base.

Antes del siguiente:

```bash
docker tag $(docker inspect --format '{{.Image}}' $API) inventory-api:6b
docker exec $DB pg_dump -U postgres -d postgres -Fc > ~/backup-6c.dump   # o el mismo comando que usaste para backup-6a
```

## 3. PR #64 (6c: borrar columnas, migración 069)

- La 069 se revisa sola: si algo no cuadra **aborta sin borrar nada**, el contenedor nuevo
  **no arranca** (se reinicia y vuelve a abortar) y la API queda caída. Si los logs dicen
  `069: no cuadra` o `lock timeout` repetido: **revertir el merge de inmediato** (la base
  sigue en 068, no hay nada que bajar) y pasar ese log. Revisar antes del merge que
  `reconcile_stock` y `reconcile_memberships` den 0 minimiza esto.
- Si sube bien: `alembic current` = **069**, conciliaciones en 0 (nombres nuevos:
  `account_without_membership`, `non_owner_without_branch`, `store_without_active_owner`;
  `missing_primary_row`, `store_without_primary`, `row_of_other_store`,
  `batches_over_branch_stock`).

### Vuelta atrás de la 6c (en este orden)

1. **Bajar la base con la imagen nueva** (la que tiene la 069):

   ```bash
   docker exec $API alembic downgrade 068
   docker exec $API alembic current   # 068
   ```

   Recrea las columnas con los datos de ese momento y los 4 triggers; si no cuadra, aborta
   sin cambiar nada.
2. Revertir el merge de #64 en GitHub (o redesplegar `inventory-api:6b`).
3. Verificación de arriba (las conciliaciones de la 6b).

**No** redesplegar el código anterior sin el paso 1: con la base en 069 ese código no
encuentra `products.stock` ni `users.store_id`.

Último recurso (si todo lo anterior falla): restaurar `~/backup-6c.dump` (se pierde lo
vendido desde el backup).

## Qué se ensayó en local antes

- El backup de producción 055 → 069 y la vuelta atrás 069 → 068 → 069: todo cuadra.
- La base local en 069, `alembic downgrade 068` y la imagen de `main` (el código de hoy en
  producción) arrancando contra ella: vende, ajusta, sincroniza; conciliaciones en 0.
