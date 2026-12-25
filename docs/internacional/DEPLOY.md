# Deploy del plan Internacional (I1 → I2 → I3)

Merge a `main` = deploy automático en Dokploy. **Un PR a la vez y en orden**: #65 (I1),
luego #66 (I2), luego el de I3. Los PR están apilados (la base de I2 es la rama de I1 y la
de I3 la de I2): al mergear uno, cambiar en GitHub la base del siguiente a `main` antes de
mergearlo.

Todos los comandos van **en el servidor** (`ssh root@<servidor>`) salvo el `scp`.

| Contenedor | Nombre |
|---|---|
| API | `inventory-app-inventory-app-qielwu-api-1` |
| Base | `inventory-app-inventory-app-qielwu-inventory-db-1` |

**Qué cambia para las 2 tiendas de producción: nada visible.** Quedan en Bolivia
(`BO` / `BOB` / `es-BO` / `America/La_Paz`); los montos, las horas y los textos son los de
siempre. Ninguna fase agrega variables de entorno.

## I1 (#65): tiene migración (070)

1. **Backup antes del merge:**

   ```bash
   docker exec inventory-app-inventory-app-qielwu-inventory-db-1 pg_dump -U postgres -d postgres -Fc > ~/backup-antes-i1-$(date +%F-%H%M).dump
   ```

   ```bash
   ls -lh ~/backup-antes-i1-*.dump
   ```

   En tu máquina:

   ```bash
   scp root@<servidor>:~/backup-antes-i1-*.dump ~/backups/
   ```

2. Merge de #65. La migración corre al arrancar el contenedor (~1 s con los datos de hoy;
   si fallara, el contenedor no arranca y sigue el anterior).

3. **Verificación (solo lectura):**

   ```bash
   docker exec inventory-app-inventory-app-qielwu-api-1 alembic current
   ```

   Tiene que decir `070 (head)`.

   ```bash
   docker exec inventory-app-inventory-app-qielwu-inventory-db-1 psql -U postgres -d postgres -Atc "select country, currency, locale, timezone, count(*) from stores group by 1,2,3,4;"
   ```

   Tiene que decir `BO|BOB|es-BO|America/La_Paz|2`.

   ```bash
   docker logs --since 10m inventory-app-inventory-app-qielwu-api-1 2>&1 | grep -iE "error|traceback" | tail -20
   ```

   Lo normal es que no muestre nada.

4. **Vuelta atrás** (solo si hace falta): revertir el merge en GitHub y, con el contenedor
   anterior corriendo, bajar la migración:

   ```bash
   docker exec inventory-app-inventory-app-qielwu-api-1 alembic downgrade 069
   ```

## I2 (#66): solo la web, sin migración

Merge y revisar en el navegador una de las tiendas: Vender, Caja y un recibo muestran
`Bs` como siempre. Logs como arriba. Vuelta atrás: revertir el merge.

## I3: backend + web, sin migración

Merge y verificar:

```bash
docker exec inventory-app-inventory-app-qielwu-api-1 alembic current
```

Sigue en `070 (head)`: I3 no tiene migración.

```bash
docker logs --since 10m inventory-app-inventory-app-qielwu-api-1 2>&1 | grep -iE "error|traceback|invalid_amount" | tail -20
```

Un `invalid_amount` sería alguien mandando centavos en una moneda sin centavos. En las
tiendas bolivianas no puede pasar (BOB usa centavos).

Lo que cambia desde I3:

- **Registro con país**: la página de registro pide el país (Bolivia por defecto). Una
  tienda nueva de otro país queda con su moneda, formato y zona. Con Google, la tienda
  nueva queda en Bolivia y el dueño la cambia en Configuración → País y moneda antes de
  abrir la primera caja.
- Las horas y "hoy" de la web salen de la zona del negocio (en Bolivia: La Paz, como siempre).
- El tipo de cambio del Inicio solo se muestra en tiendas en BOB.

Vuelta atrás: revertir el merge (no hay datos que deshacer).

## Después de I3: Google con país y aviso (sin migración)

Merge y logs como arriba. Para revisar en producción: en "Crear tienda", elegir un país y
tocar "Crear con Google" con una cuenta nueva; la tienda tiene que quedar en ese país.
Las 2 tiendas de siempre no ven el aviso (ya abrieron caja). Vuelta atrás: revertir el merge.

## Pendiente de antes (Fase 6)

Si todavía no se hizo, la verificación después de #64 (`alembic current` → 069 antes de I1;
`reconcile_stock` y `reconcile_memberships` → `"problems": 0`), en
`docs/negocio-sucursales/DEPLOY-FASE6.md`.
