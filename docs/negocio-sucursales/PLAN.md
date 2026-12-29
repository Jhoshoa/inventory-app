# Negocios, sucursales y personas en varios negocios — plan (v2)

> Estado: **en implementación — Fases 0 a 3 hechas y en producción; Fase 4 en curso** (ver §14.1 a §14.11). Mockups en [`mockups/`](mockups/) (se abren en el
> navegador). **Ya existe** (lo hizo el panel de plataforma, fase A3, 2026-12-22):
> la tabla `store_features` (migración 053, tal como §4.2), `plans.features`, el
> interruptor `MULTI_BRANCH_RELEASED` (por defecto `false`) y el panel para prender o
> apagar funciones por tienda con límite y fecha de fin
> ([plan de plataforma](../plataforma/PLAN.md) §6.7 y §8). **No se crean de nuevo**: la
> Fase 1 los reutiliza y solo agrega `features.has` / `features.limit` en
> `CurrentContext` y su uso en las pantallas.
> v1: 2026-11-13. **v2: 2026-12-22** — revisada contra el código: activación por negocio
> (`store_features`), protección de lo ya probado, datos de producción, sincronización del
> stock, escritura doble, integridad en la base, lotes en transferencias y escalabilidad.
> Los cambios de v2 están marcados con **(v2)**.

## 0. Glosario (v2)

| Palabra | Qué es | En la base |
|---|---|---|
| **Persona** | Una cuenta (un correo, una contraseña o Google) | `users` |
| **Negocio** | La empresa del cliente: catálogo, precios, personas, plan | `stores` (no se renombra) |
| **Sucursal** | Un local físico donde hay stock, caja y ventas | `branches` (nueva) |
| **Membresía** | Que una persona trabaje en un negocio, con un rol | `memberships` (nueva) |
| **Lugar** | Estante o zona *dentro* de una sucursal ("Pasillo 2") | `store_locations` (no es una sucursal) |
| **Función** | Algo que un negocio tiene activado (p. ej. Multi-sucursal) | `store_features` (nueva) |

> Ojo: en otros sistemas *location* significa sucursal. Aquí **no**: "lugar" es un estante.

## 1. Objetivo

Que la app tenga una jerarquía clara y escalable sin cambiar la experiencia de hoy:

```
Persona (una cuenta, un correo)
  └─ Membresía (rol)  ──>  Negocio  (funciones, catálogo, precios, personas, cobro)
                              └─ Sucursal (stock, caja, ventas, lugares, pedidos para recoger)
```

- **Todo negocio nace con 1 sucursal** ("Principal"). Con una sola sucursal la app se ve
  y funciona **igual que hoy**: no aparece la palabra "sucursal" en ninguna pantalla.
- **Más de una sucursal** es la función **Multi-sucursal**, que se **activa a mano por
  negocio** (v2) desde el panel de administración. Más adelante la activará el cobro del
  plan, sin cambiar el código.
- **Una persona puede estar en varios negocios** (dueña de dos tiendas, o cajera en dos
  tiendas distintas) con **una sola cuenta**. Esto no depende de ninguna función.

La jerarquía es el modelo estándar de la industria (empresa → ubicaciones/almacenes en
Shopify, Square u Odoo): escala a bodegas, varias cajas por sucursal o precios por
sucursal sin rehacer nada (§13).

## 2. Cómo está hoy (revisado en el código)

| Hoy | Problema para lo que viene |
|---|---|
| `stores` tiene todo: datos, cobro, catálogo, políticas. **16 tablas** tienen `store_id` (v2: corregido, v1 decía 24). | Bien como "negocio"; falta un nivel debajo (sucursal). |
| `products.stock` es un número por producto. Lotes, lugares, movimientos y caja son por tienda. | El stock, los lotes, la caja y las ventas tienen que ser **por sucursal**. |
| **(v2)** La sincronización manda el stock como **número fijo** (`_apply_product_upsert`: `model.stock = payload.stock`) y cualquier venta o ajuste sube `products.version`. | Con varias sucursales un celular pisaría el stock de otra, y una venta chocaría con un cambio de precio. |
| **(v2)** `uq_store_business_days_store_date`: una jornada por tienda y día. | La segunda sucursal no podría abrir caja. |
| `users.store_id` y `users.role`: una persona pertenece a **una** tienda. `users.email` es único. `users.is_active` mezcla "cuenta" y "trabaja aquí". | Invitar a alguien que ya usa la app en otra tienda falla ("Este email ya pertenece a un usuario existente"). |
| La tienda activa sale de `user_metadata.store_id` del token (`dependencies.py`) y se confirma con la base. | Con varios negocios la fuente tiene que ser la base (membresías), nunca el token. |
| **(v2)** El backend no guarda sesión: la web llama por su proxy de Next, que pone el token (cookies httpOnly → `Authorization: Bearer`). | El contexto (negocio + sucursal) tiene que viajar en cada petición y validarse. |
| Datos sin conexión: una sola base local `tiendastock-offline` por equipo; `PendingSale` no guarda tienda, sucursal ni persona. | Si alguien cambia de negocio/sucursal, o **otra persona** entra en el mismo celular, se mezclan catálogo y **ventas pendientes**. Lo más delicado. |
| **(v2)** `entrypoint.sh` corre `alembic upgrade head` al arrancar el contenedor. | Una migración que falla deja la API reiniciándose: backup y ensayo obligatorios. |
| La suscripción vive en `stores`; ya existe `storefront_tier`; el panel de admin ya cambia el cobro por negocio (`PATCH /billing/admin/stores/{id}/billing`) y registra en `billing_audit_log`. | Base para activar funciones por negocio y auditarlas. |
| **Producción:** 2 tiendas con datos reales. | Hay que migrarlas sin perder nada y verificarlo (§8). |
| `apps/mobile` (Expo) sin cambios desde el primer commit. | Fuera de alcance; la web (PWA) es el cliente en celular y PC. |

## 3. Decisiones de diseño (y por qué)

1. **`stores` sigue siendo el negocio.** No se renombra la tabla: las 16 tablas, la API y
   el catálogo público siguen igual. En la interfaz se dice "Negocio" solo cuando hace
   falta (selector de negocios, plan).
2. **Tabla nueva `branches`** debajo de `stores`. Lo que pasa físicamente en un local lleva
   `branch_id`; lo que es del negocio sigue con `store_id`:

   | Es del **negocio** (`store_id`) | Es de la **sucursal** (`branch_id`, además de `store_id`) |
   |---|---|
   | Productos (nombre, SKU, código, precio, costo, foto, categoría, descuentos) | **Stock** (`product_stock`: cantidad y stock mínimo por sucursal) |
   | Categorías (`product_categories`) | Lotes y vencimientos (`product_batches`, `batch_consumptions`) |
   | Personas, membresías e invitaciones (`user_invitations` + sucursales invitadas) | Lugares (`store_locations`, `product_locations`) |
   | Funciones y cobro (`store_features`, `billing_audit_log`) | Caja y jornada (`store_business_days`, eventos, `cash_movements`) |
   | Política de descuentos | Ventas y anulaciones (`sales`; `sale_items` hereda de la venta) |
   | Catálogo público (uno por negocio) | Movimientos de stock (`stock_movements`) |
   | Importaciones (`import_jobs` + `branch_id` destino del stock) **(v2)** | Pedidos del catálogo: sucursal donde se recoge (`storefront_requests`) |
   | Tipo de cambio (`exchange_rates`, global) | Cambios sincronizados (`sync_changes`) y transferencias |

   El **precio es del negocio**. Un precio por sucursal queda como mejora futura en **su
   propia tabla de excepciones** (v2), no dentro de `product_stock`, para no mezclar stock
   con precios.
3. **Un solo modelo de datos para todos (v2, decisión central).** No hay "negocios
   viejos" y "negocios nuevos": **un negocio sin Multi-sucursal es un negocio con
   exactamente 1 sucursal.** Todos usan `branches`, `product_stock` y `memberships`; el
   código es uno solo. Así no hay dos sistemas en paralelo que probar y mantener.
4. **Los interruptores van sobre lo nuevo, nunca sobre los datos ni sobre lo viejo (v2).**
   Ver §4.
5. **Membresías.** `memberships(user_id, store_id, role, is_active, last_used_at)` y
   `membership_branches(membership_id, branch_id)`. Una persona = una cuenta (el correo
   sigue único) con varias membresías. Reemplazan a `users.store_id` y `users.role`.
   **(v2)** `users.is_active` pasa a significar solo "cuenta suspendida en la plataforma";
   "ya no trabaja en este negocio" es `memberships.is_active`. Desactivar a alguien en el
   negocio A no lo afecta en B.
6. **Contexto activo = negocio + sucursal (v2: precisado).** El proxy de Next guarda la
   elección en una cookie y la manda en cada petición como `X-Store-Id` y `X-Branch-Id`.
   El backend la valida **en cada petición** contra las membresías en un único lugar
   (`CurrentContext`). El navegador solo *propone*; la API decide. El token solo dice
   quién es la persona: se deja de leer y escribir `user_metadata.store_id`.
7. **Permisos, no roles en el código (v2).** El código pregunta
   `can(ctx, "sales.void", branch)`; una tabla en el código dice qué puede cada rol (§5).
   Un rol nuevo mañana (p. ej. "Bodeguero") es una fila, no `if` repartidos.
8. **Integridad en la base, no solo en el código (v2).** Toda tabla con sucursal tiene
   una clave foránea compuesta `(store_id, branch_id) → branches(store_id, id)`: es
   **imposible** guardar una fila con la sucursal de otro negocio.
9. **Stock en dos versiones separadas (v2).** El catálogo tiene `products.version`; el
   stock tiene `product_stock.version`. Una venta en una sucursal ya no choca con un
   cambio de precio. Desde el celular **el stock solo viaja como cambios (+/−) de una
   sucursal**, nunca como número fijo (§7).
10. **Transferencias como documento** (enviar → en tránsito → recibir), no como dos
    ajustes sueltos: deja rastro, maneja diferencias y nunca "crea" stock (§6.6).
11. **Migraciones en dos tiempos (expandir y después contraer)** con **escritura doble**
    del stock y conciliación diaria hasta borrar lo viejo (§8).

## 4. Activación por negocio: funciones e interruptores (v2)

### 4.1 Dos tipos de interruptor

| | **Interruptor global** (de despliegue) | **Funciones por negocio** (comerciales) |
|---|---|---|
| Para qué | Apagar todo lo nuevo de inmediato si algo falla | Decidir qué negocio tiene Multi-sucursal |
| Dónde | Variable de entorno: `MULTI_BRANCH_RELEASED`, `STOCK_READ_SOURCE` | Tabla `store_features` |
| Duración | Temporal: se borra en la Fase 6 | Permanente |
| Quién | Nosotros (Dokploy) | Administrador de la plataforma (panel) |

Un negocio tiene una función solo si **el interruptor global está encendido Y el negocio
la tiene activada**.

### 4.2 La tabla `store_features`

> **Hecha** (migración 053). La regla vive en `apps/backend/src/domain/entities/features.py`
> (`resolve_feature`): global encendido y (fila manual vigente, si no el plan). Los cambios
> van a `billing_audit_log` y a `platform_audit_log`.

```
store_features
  store_id      → negocio
  feature       → "multi_branch" | "transfers" | "branch_manager_role" | "consolidated_reports"
  enabled       → sí / no
  limit_value   → p. ej. máximo de sucursales (multi_branch: 3)
  source        → "manual" (hoy) | "plan" (cuando haya cobro automático)
  granted_by, granted_at, expires_at, note
  UNIQUE (store_id, feature)
```

- **Sin filas = como hoy.** Una tienda normal no tiene ninguna fila y se ve igual.
- **Hoy:** el administrador la activa a mano en el panel (junto al cobro que ya existe).
  Cada cambio queda en `billing_audit_log` con quién, cuándo y nota.
- **Mañana (cobro):** el cobro del plan escribe las mismas filas con `source = "plan"`.
  **El resto del código no cambia.** Una fila `manual` no la pisa el cobro (clientes
  especiales, pruebas).
- `expires_at` permite pruebas gratis por tiempo ("Multi-sucursal 30 días").
- **Quitar la función** aplica las reglas de bajar de plan (§6.10): no se borra nada.
- Reemplaza a `stores.plan` + `store_entitlement_overrides` de la v1: **una sola fuente de
  verdad**.

### 4.3 Una sola pregunta en el código

- Backend: `features.has(ctx, "multi_branch")` y `features.limit(ctx, "multi_branch")`,
  calculado una vez por petición en `CurrentContext`. **La API rechaza** (403 con mensaje
  claro) todo lo que la función no permite; esconder botones no basta.
- Web: `useFeature("multi_branch")`, leído de `GET /me/context` (persona, negocio,
  sucursal, rol, permisos y funciones). Celular y PC leen lo mismo, así que muestran
  exactamente lo mismo.
- Sin servicio externo (LaunchDarkly, etc.): para funciones por negocio, una tabla propia
  es gratis, auditable y suficiente.

### 4.4 Qué controla el interruptor (y qué no)

| Detrás de Multi-sucursal | **Para todos** (no tiene interruptor) |
|---|---|
| Crear la 2.ª sucursal en adelante | Sucursal Principal, `branch_id`, `product_stock` |
| Selector y franja de sucursal | Membresías (y varios negocios por persona) |
| Rol Encargado | Contexto validado en cada petición |
| Transferencias | Sincronización del stock por cambios (+/−) |
| Reportes consolidados y por sucursal | Base sin conexión por negocio + sucursal |
| Columna opcional `sucursal` en el CSV | Todo lo que ya existe, con el mismo resultado |

## 5. Roles y permisos

| Permiso | Dueño (negocio) | Encargado *(solo Multi-sucursal)* | Cajero |
|---|---|---|---|
| `sales.create`, ver productos | Todas las sucursales | Sus sucursales | Sus sucursales |
| `cash.open_close`, `cash.movements` | ✓ | Sus sucursales | — (como hoy) |
| `sales.void` | ✓ | Sus sucursales | — |
| `sales.void_own` (sus propias ventas, día de caja abierto) | ✓ | — | Si el dueño lo permite |
| `catalog.edit` (productos, precios, categorías) | ✓ | — | — |
| `stock.adjust` (stock, lotes, lugares) | ✓ | Sus sucursales | — |
| `transfers.send` | ✓ | Desde sus sucursales | — |
| `transfers.receive` | ✓ | En sus sucursales | ✓ (si el dueño lo permite) |
| `reports.view` | Todas + consolidado | Sus sucursales | — (como hoy) |
| `people.manage` | ✓ | — | — |
| `branches.manage`, plan, catálogo público, políticas | ✓ | — | — |

- Con **1 sucursal** solo existen Dueño y Cajero, exactamente como hoy.
- **Permisos extra del cajero** (`stores.cashier_permissions`, migración 059): una lista
  que el dueño enciende en Configuración → Personas, todo apagado por defecto. Hoy solo
  `sales.void_own`: el cajero anula **sus** ventas, **mientras la caja del día de esa venta
  siga abierta**, siempre con motivo y con internet. La API pone los límites (no solo la
  pantalla) y dice `can_void` por venta; el cierre y Reportes muestran "Anuladas por
  persona" (cuántas y por cuánto). Con Multi-sucursal la lista pasa a ser por membresía
  o por rol sin cambiar la pregunta en el código (`can_with_grants`).
- El Dueño ve siempre todas las sucursales. Encargados y cajeros tienen una o varias
  (`membership_branches`). **Al menos un dueño activo por negocio** (regla actual, ahora
  sobre `memberships`).

## 6. Flujos

### 6.1 Entrar (persona en uno o varios negocios) — mockup M1

- **1 negocio y 1 sucursal permitida:** entra directo, como hoy.
- **Varios negocios:** "¿A qué tienda entras?" con nombre, logo, rol y sucursal. Recuerda
  la última (`last_used_at`); la próxima vez entra directo y se cambia desde el menú.
- **1 negocio con varias sucursales permitidas** (cajero en 2 locales): elige sucursal
  al entrar; la caja y las ventas van a esa sucursal.

### 6.2 Saber dónde estoy y cambiar — mockup M2

- **Solo si hay más de una opción** (varios negocios o varias sucursales permitidas):
  - Celular: franja fina bajo el título: "Tienda Local · Centro ▾".
  - Escritorio: el bloque de la tienda arriba de la barra lateral muestra la sucursal y
    abre el selector.
- Con 1 negocio y 1 sucursal: nada nuevo.
- Cambiar no cierra sesión. Las ventas sin enviar de la sucursal anterior se siguen
  enviando a **su** sucursal (§7).

### 6.3 Invitar a alguien que ya usa la app — mockup M4

- Si el correo ya tiene cuenta, la invitación **agrega una membresía**: llega el mismo
  correo y la persona acepta **entrando con su contraseña** (o Google), sin crear otra
  cuenta. Si no tiene cuenta, el flujo de hoy.
- **(v2)** La invitación guarda rol **y sucursales** (`user_invitation_branches`); al
  aceptarla se crean la membresía y sus sucursales en una sola transacción.
- Sin Multi-sucursal: solo Dueño o Cajero, en la Principal (como hoy).
- Pendientes (Google sin contraseña, correo solo en Supabase, "Crear mi propia tienda"):
  ver [PENDIENTES-personas.md](PENDIENTES-personas.md).

### 6.4 Sucursales — mockup M3

- Configuración → **Sucursales** (solo con la función): lista con estado de caja de hoy,
  ventas del día y personas; crear, editar (nombre, dirección, teléfono, horario) y
  desactivar.
- **(v2)** Crear revisa el límite `limit_value` **bloqueando la fila del negocio**, para
  que dos creaciones a la vez no pasen el límite.
- Desactivar exige: stock en 0 (o transferido), caja cerrada y **ninguna transferencia en
  camino** (v2). Nunca se borra (las ventas viejas la siguen nombrando). La Principal no
  se puede desactivar.
- Sin la función: la tarjeta muestra la sucursal única y "Abre otra sucursal con
  Multi-sucursal".

### 6.5 Stock por sucursal — mockup M5

- En Productos y en Vender se ve **el stock de la sucursal activa**.
- El detalle del producto (dueño/encargado, con la función) suma "Stock por sucursal" con
  la cantidad de cada una, lo que está en camino y un botón **Transferir**.
- Productos nuevos: el stock inicial va a la sucursal activa. **(v2)** Las filas de
  `product_stock` se crean solo cuando hacen falta: si no hay fila, el stock es 0.
- **(v2)** Regla de lotes por sucursal: la suma de los lotes de una sucursal nunca supera
  su stock; la diferencia es stock "sin lote" (igual que hoy, pero por sucursal).

### 6.6 Transferencias entre sucursales — mockup M6

Estados: **Borrador → Enviada (en tránsito) → Recibida** (o **Cancelada** antes de recibir).

1. **Crear** (origen, destino, productos y cantidades). Avisa si una cantidad supera el
   stock del origen.
2. **Enviar**: el stock **sale del origen** (`transfer_out`). Los lotes salen por FEFO
   (primero los que vencen antes). **(v2)** Cada lote y cantidad se guarda en
   `stock_transfer_item_batches`; la parte "sin lote" se guarda aparte.
3. **En tránsito**: ninguna de las dos sucursales lo puede vender. En Inicio de la
   destino: "1 transferencia por recibir".
4. **Recibir**: se confirma cada producto; si llegó menos, se anota la diferencia con
   motivo (faltante, dañado). Entra lo recibido (`transfer_in`) creando en destino lotes
   con **la misma fecha de vencimiento**; la diferencia queda como `transfer_loss`.
   **(v2)** La pérdida se descuenta primero de la parte "sin lote" y luego del lote que
   vence **más tarde**.
5. **Cancelar** (solo enviada y no recibida): el stock vuelve al origen, **a los mismos
   lotes** (v2).

Reglas:
- Número correlativo por negocio (T-0001) con un **contador bloqueado** (como
  `next_sku_number`) (v2).
- Enviar, recibir y cancelar son **idempotentes** (v2): llevan una clave; un doble toque
  o un reintento no descuenta dos veces.
- **(v2)** Las filas de `product_stock` se bloquean **siempre en orden de `product_id`**
  (en ventas y transferencias) para evitar bloqueos cruzados.
- Nunca se edita una transferencia enviada; todo queda con quién y cuándo.
- **Necesitan conexión** en esta versión (D-B4).

### 6.7 Caja y ventas por sucursal

- Cada sucursal abre y cierra su propia caja. La jornada lleva `branch_id`; la regla única
  pasa a `(branch_id, business_date)` (v2). Vender usa la sucursal activa.
- Ventas, anulaciones y recibos llevan la sucursal (el recibo muestra su dirección).

### 6.8 Reportes — mockup M7

- Con la función: selector **Todas las sucursales** (consolidado, solo dueño) o una
  sucursal. Sin la función: igual que hoy.
- Ventas por sucursal; Cierres de caja por sucursal; Movimientos de stock incluye
  transferencias; Descargas con columna sucursal (solo con la función).

### 6.9 Catálogo público y pedidos

- Un catálogo por negocio. Con varias sucursales, el cliente elige **dónde recoge**; el
  stock mostrado es el de esa sucursal. **(v2)** `create_storefront_request` revisa la
  disponibilidad con el stock **de la sucursal elegida**. Las sucursales en solo lectura
  no aparecen como punto de retiro.
- Pedidos: filtro por sucursal; cada sucursal ve los suyos.

### 6.10 Plan, cobro y quitar la función — mockup M8

- Planes: **Estándar** (1 sucursal) y **Multi-sucursal** (D-B1). Hoy se activa a mano
  (§4); el pago sigue por WhatsApp como hoy.
- **Quitar la función con 2+ sucursales activas** (v2: precisado): no se borra nada; las
  sucursales extra quedan en **solo lectura**:
  - no abren caja ni venden en línea, no reciben stock nuevo ni ajustes;
  - **sí** se aceptan las ventas sin conexión hechas antes del cambio (nunca se pierde
    una venta), y **sí** se pueden recibir o cancelar las transferencias en camino;
  - sus datos siguen en los reportes.

### 6.11 Importar CSV (v2)

- Los encabezados obligatorios quedan **exactamente iguales**. Un archivo de hoy funciona
  igual.
- Con Multi-sucursal se acepta una columna **opcional** `sucursal` (nombre); si no viene,
  el stock va a la sucursal activa (guardada en `import_jobs.branch_id`).
- Sin la función, si llega la columna `sucursal` se ignora con un aviso.
- El lote inicial (`vence`) se crea en la sucursal destino.

## 7. Datos sin conexión y sincronización (lo más delicado)

- Una base local **por negocio y sucursal**: `tiendastock-<negocio>-<sucursal>`, con su
  propio cursor de sincronización.
- **(v2)** Cada venta pendiente guarda `store_id`, `branch_id` y **`user_id`** (quién
  vendió): si otra persona entra en el mismo celular, la venta se envía con su autor y a
  su sucursal.
- **(v2)** El envío se agrupa por negocio + sucursal; **la sucursal sale de cada venta
  pendiente**, no de la sucursal activa en ese momento.
- La API rechaza una venta de una sucursal donde la persona ya no tiene permiso: queda
  "por revisar", nunca se pierde.
- **(v2) Sincronización del stock dividida:**
  - *Catálogo* (`product.upsert`): nombre, precio, etc. **sin stock**; versión `products.version`.
  - *Stock*: solo `stock_movement.create` con `quantity_delta` y `branch_id`; versión
    `product_stock.version`.
  - *Pull*: trae los productos cambiados y el `product_stock` **de la sucursal** cambiado.
  - Compatibilidad: si una app vieja manda `product.upsert` con `stock`, la API lo
    convierte en un cambio (+/−) contra la Principal y deja registro.
- **Migración en el equipo** (una vez, al abrir la versión nueva, **antes de cualquier
  envío**): si existe `tiendastock-offline`, sus ventas pendientes se mueven a la base de
  la sucursal Principal (con el negocio y la persona de la sesión) y el catálogo se
  vuelve a bajar. Se borra la base vieja solo si quedó vacía.
- `device_id` sigue siendo del equipo.

## 8. Datos en producción, migración y vuelta atrás (v2)

### 8.1 Expandir → escritura doble → contraer

1. **Expandir** (Fase 1): tablas y columnas nuevas, copia de datos. Lo viejo sigue.
2. **Escritura doble** (Fases 1–5): cada cambio de stock escribe `product_stock` **y**
   `products.stock` (= stock de la Principal) en la misma transacción. Lo mismo
   `memberships` ↔ `users.store_id/role`. **(Fase 1b: lo hace un trigger de la base, en la
   misma sentencia; ver §14.3.)**
3. **Conciliación diaria**: una revisión compara `products.stock` con la Principal en
   `product_stock` y la suma de lotes por sucursal; avisa si algo no cuadra.
4. **De dónde se lee**: `STOCK_READ_SOURCE=legacy|branch` (variable de entorno) cambia la
   fuente **sin redesplegar**. Se pasa a `branch` cuando la conciliación lleva días limpia.
5. **Contraer** (Fase 6): se borra lo viejo **solo** tras ≥ 2 semanas sin diferencias.

### 8.2 Migración de las 2 tiendas

- **Ensayo previo** con el último backup de producción restaurado en el stack local.
- **Idempotente** (se puede correr dos veces sin efecto) y, con estos volúmenes, en **una
  sola transacción**: o entra todo o nada.
- Pasos por negocio: crear la **Principal** (nombre, dirección, teléfono del negocio) →
  `branch_id` = Principal en todas las filas → `product_stock` desde `products.stock` y
  `min_stock` → `memberships` desde `users.store_id`/`role` (dueño con todas las
  sucursales, cajeros con la Principal).
- **Verificación automática dentro de la migración** (si algo no cuadra, aborta):
  - mismas filas antes y después en cada tabla;
  - suma de stock por tienda = suma de su Principal;
  - ventas, jornadas y movimientos por tienda = por sucursal;
  - cada usuario con tienda tiene su membresía; cada tienda, al menos un dueño;
  - ninguna fila con `branch_id` nulo.
- **Día del despliegue**: backup justo antes → despliegue → mismas revisiones en
  producción → prueba manual corta (vender, abrir y cerrar caja, sincronizar desde un
  celular con ventas pendientes).

### 8.3 Vuelta atrás

- **Fases 1–5:** volver al código anterior es seguro gracias a la escritura doble (lo
  viejo siempre está al día). No hace falta bajar la migración.
- **Interruptores:** `MULTI_BRANCH_RELEASED=false` apaga todo lo nuevo; `STOCK_READ_SOURCE=legacy`
  vuelve a leer el stock viejo.
- **Después de la Fase 6** no hay vuelta atrás de esquema: solo arreglos hacia adelante
  (por eso la Fase 6 espera).
- Último recurso: el backup del día del despliegue.

## 9. Proteger lo que ya está probado (v2)

Regla: **todo cambio a un flujo probado es aditivo, opcional y con sucursal implícita**
(la activa, o la Principal).

- **API:** las respuestas solo **ganan campos**; nunca pierden ni cambian uno. Una
  petición sin sucursal usa la Principal.
- **Tests existentes sin tocar:** en la Fase 1 todos los tests actuales deben pasar
  **sin cambiar lo que verifican** (solo se permite ajustar fixtures). Si uno falla,
  cambiamos comportamiento: es un error.
- **Tests de contrato:** se guarda el JSON de hoy de un negocio de 1 sucursal (productos,
  venta, caja, pull de sincronización, CSV) y se compara después del cambio.
- **Comparación visual:** capturas de las pantallas principales a 375, 768 y 1280 px de
  un negocio sin la función, antes y después: deben salir iguales.
- **Tests de aislamiento:** dos negocios con dos sucursales en cada área; nada se cruza.
- **Ningún flujo nuevo es visible sin la función** (test que recorre la app sin filas en
  `store_features` y busca la palabra "sucursal").

## 10. Cambios de base de datos (resumen)

Tablas nuevas: `branches` (con `kind` y `timezone`, §13), `product_stock`, `memberships`,
`membership_branches`, `user_invitation_branches`, `store_features`, `stock_transfers`,
`stock_transfer_items`, `stock_transfer_item_batches`.

Columnas nuevas `branch_id` (NOT NULL después de copiar, con FK compuesta
`(store_id, branch_id)`): `product_batches`, `batch_consumptions`, `store_locations`,
`product_locations`, `store_business_days`, `store_business_day_events`,
`cash_movements`, `sales`, `stock_movements`, `storefront_requests`, `sync_changes`,
`held_sync_changes` **(Fase 1a: agregada; las ventas "por revisar" también son de una
sucursal)** e `import_jobs`. **Hecho en la migración 056.**

Reglas únicas e índices que cambian:
- `uq_store_business_days_store_date` → `(branch_id, business_date)`.
- `UNIQUE (store_id, id)` en `branches` (para las FK compuestas).
- `product_stock`: PK `(product_id, branch_id)`, `CHECK (quantity >= 0)`.
- Índices `(branch_id, …)` donde hoy hay `(store_id, …)` en ventas, jornadas, caja y
  movimientos; se mantienen los de `store_id` para el consolidado. **(Fase 1a: se crean
  en la Fase 3, junto con las consultas por sucursal que los usan; hoy ninguna consulta
  filtra por sucursal y un índice sin consulta solo cuesta en cada escritura.)**

## 11. API (resumen)

- `CurrentContext`: persona + negocio + sucursal + rol + permisos + funciones, una sola
  dependencia, desde `X-Store-Id`/`X-Branch-Id` validados contra membresías. Los
  repositorios de datos de sucursal **exigen** el contexto (no se pueden llamar sin
  `branch_id`).
- `GET /me/memberships`, `POST /session/context` (cambiar) ✅ Fase 2. `GET /me/context`
  no hizo falta: el login y `/auth/me` ya traen la tienda, el rol y la sucursal.
- `CRUD /branches` (con la función). `GET /products/{id}/stock` (por sucursal).
- `CRUD /stock-transfers`, `POST /stock-transfers/{id}/send`, `/receive`, `/cancel`
  (idempotentes).
- Admin: `PUT /admin/stores/{id}/features/{feature}` (activar, límite, vence, nota).
- Reportes aceptan `branch_id` o `all` (solo dueño, con la función).
- **Compatibilidad**: mientras lleguen apps viejas, una petición sin sucursal usa la
  Principal y un `product.upsert` con `stock` se convierte en un cambio (+/−). Se retira
  en la Fase 6 cuando ya no lleguen (se registra cuántas llegan).

## 12. Riesgos y cómo se resuelven

| Riesgo | Solución |
|---|---|
| Mezclar ventas sin conexión entre negocios, sucursales o personas | Base local por negocio+sucursal; cada venta con negocio, sucursal y persona (§7), en la Fase 0 |
| Un celular pisa el stock de otra sucursal | Stock solo como cambios (+/−) por sucursal; versiones separadas (§7) |
| Romper funciones ya probadas (CSV, ventas, caja, sync) | Un solo modelo, cambios aditivos, tests viejos sin tocar, tests de contrato, comparación visual (§9) |
| Perder o desfasar datos de las 2 tiendas al migrar | Ensayo con backup real, una transacción, verificación automática, backup del día (§8.2) |
| No poder volver atrás | Escritura doble (trigger, §14.3) + conciliación + `STOCK_READ_SOURCE` + contraer al final (§8) |
| Un camino que cambia el stock se olvida de `product_stock` | La copia la hace la base (trigger sobre `products`), no cada caso de uso; la conciliación diaria lo detectaría |
| Algo nuevo falla en producción | `MULTI_BRANCH_RELEASED=false` lo apaga sin redesplegar |
| Una consulta olvida filtrar por sucursal | Repositorios que exigen el contexto + FK compuestas + tests de aislamiento |
| Fila con la sucursal de otro negocio | FK compuesta `(store_id, branch_id)` |
| Confiar en el token para saber la tienda | `CurrentContext` desde la base; se deja de usar `user_metadata.store_id` |
| La 2.ª sucursal no puede abrir caja | Regla única de jornada por `(branch_id, business_date)` |
| Desactivar a alguien en un negocio lo bloquea en otro | `memberships.is_active` por negocio; `users.is_active` solo para la cuenta |
| Stock negativo o "creado" en transferencias | Documento con estados, una transacción por paso, `FOR UPDATE` en orden de `product_id`, `CHECK (quantity >= 0)` |
| Doble toque al enviar o recibir | Acciones idempotentes con clave |
| Lotes perdidos en transferencias | `stock_transfer_item_batches`; reglas de pérdida y cancelación (§6.6) |
| Dos sucursales creadas a la vez pasan el límite | Bloqueo de la fila del negocio al crear |
| Quitar la función con sucursales extra | Solo lectura, pero acepta ventas sin conexión previas y transferencias en camino |
| Pedido del catálogo sin stock en la sucursal elegida | Disponibilidad por sucursal de retiro |
| Migración falla al arrancar el contenedor | Ensayo previo + backup + migración que aborta limpia |
| Funciones activadas a mano sin rastro | `billing_audit_log` con quién, cuándo y nota |

## 13. Preparado para crecer (v2)

Cosas baratas ahora que evitan rehacer después:

- `branches.kind` (`store` | `warehouse`): una bodega sin ventas mañana.
- `branches.timezone` opcional (si está vacío usa la del negocio).
- La jornada por sucursal deja espacio para un `register_id` opcional (varias cajas por
  sucursal).
- Precio por sucursal en su propia tabla de excepciones.
- Permisos por nombre (`can(...)`): roles nuevos sin reescribir.
- `store_features` sirve para cualquier función futura de pago (no solo Multi-sucursal).
- Auditoría de cambios de rol, membresías y funciones.

## 14. Fases

> Partes ya hechas por el panel de plataforma (A3): en la Fase 1, `store_features` y el
> interruptor global; en la Fase 3, el panel de funciones; en la Fase 5, las pruebas por
> tiempo (fecha de fin) y las funciones de cada plan. Falta el precio por sucursal extra en
> el cobro (hoy se calcula con 0 sucursales extra).

| Fase | Qué | Visible para el usuario | Estimado |
|---|---|---|---|
| **0. Preparación** ✅ | Base sin conexión por negocio/sucursal con migración local; ventas pendientes con persona; `CurrentContext` y cabeceras; tests de contrato y capturas "antes"; script de ensayo con el backup real | Nada | 3 días |
| **1. Jerarquía base** | En 4 PRs, cada uno desplegado y observado antes del siguiente: **1a** ✅ `branches` + Principal, `branch_id` con FK compuestas, jornada por sucursal; **1b** ✅ `product_stock` con escritura doble, conciliación y `STOCK_READ_SOURCE`; **1c** ✅ membresías con escritura doble, permisos, contexto desde membresías con `MEMBERSHIP_READ_SOURCE`, sucursal de la petición, autor de la venta sin conexión (`synced_by`); **1d** ✅ sincronización dividida, compatibilidad con apps viejas, base sin conexión con sucursal | Nada: con 1 sucursal todo igual | 7 días |
| **2. Varios negocios por persona** ✅ | Entrar a la última tienda elegida, cambio de negocio sin cerrar sesión, invitar a cuentas existentes, franja de contexto, Personas por tienda | Solo quien está en 2+ negocios | 3 días |
| **3. Multi-sucursal** | En 4 PRs encadenados: **3a** stock, caja, ventas, lotes y lugares de la sucursal de cada petición (sin pantallas); **3b** crear sucursales y elegir la activa; **3c** encargado y personas por sucursal; **3d** reportes por sucursal y consolidado, pedidos con retiro, CSV con `sucursal`, stock por sucursal en el producto | Solo negocios con la función | 6 días |
| **4. Transferencias y stock de sucursales** | En 4 PRs encadenados (§14.11): **4a** transferencias en la API (documento, lotes, enviar/recibir/cancelar idempotentes, diferencias); **4b** pantallas de transferencias, "en camino" en el producto y aviso en Inicio; **4c** cargar stock de una sucursal por CSV (código, cantidad); **4d** sucursales extra en solo lectura cuando se quita o vence Multi-sucursal (adelantado de la Fase 5) | Solo negocios con la función | 7 días |
| **5. Plan y cobro** | Rediseñada el 2026-12-24 (§14.12), en 4 PRs: **5a** cobro correcto de sucursales (tope en el plan, extras contadas, desglose en líneas); **5b** cuenta de cobro con cargos y cambios a mitad de período (desde el próximo período o proporcional por días); **5c** otro negocio solo por la plataforma (solicitud del dueño, alta por el admin con días de prueba elegidos); **5d** complementos con precio propio | Dueños y plataforma | 8 días |
| **6. Contraer** | Tras ≥ 2 semanas de conciliación limpia, en 4 PRs (§14.13): **6a** ✅ stock solo en `product_stock` (trigger de vuelta 067, sin `STOCK_READ_SOURCE`); **6b** ✅ personas solo en `memberships` (trigger de vuelta 068), sin interruptores; **6c** ✅ migración 069 que se revisa sola, guarda una copia `legacy_*` y borra `products.stock`/`min_stock`, `users.store_id`/`role` y los 4 triggers (se puede bajar, ensayado); **6d** limpieza | Nada | 4–5 días + 1–2 semanas de observación |
| **7. Precios por sucursal** (después) | Precio o promoción solo en una sucursal, con fecha de fin, configurable (D-B8) | Solo negocios con la función | 3 días |

**Total: unas 5–6 semanas** de trabajo (v1 decía 3–4; subió por la sincronización
dividida, la escritura doble, los lotes en transferencias y la protección de lo probado),
más la espera de la Fase 6.

**Encendido:**
1. Desplegar con `MULTI_BRANCH_RELEASED=false`: las 2 tiendas no notan nada.
2. Encenderlo y activar la función **solo para un negocio demo** en producción; probar en
   celular y PC.
3. Activarla a mano para el primer cliente real, con seguimiento.
4. Con el cobro, `store_features` se alimenta desde el plan.

### 14.1 Fase 0: qué quedó hecho (2026-12-22)

- **Contrato de la API** (`apps/backend/tests/contract/`): un día completo de un negocio de
  1 sucursal (categoría, productos, stock, caja, venta, venta sin conexión, anulación,
  cierre, importar CSV —con error y correcta—, las 4 descargas CSV) guardado como foto. El
  test falla si una respuesta **pierde o cambia** un campo, una columna o una fila; ganar
  campos se permite. Corre en SQLite y Postgres en el CI.
- **Negocio en cada petición**: cabecera opcional `X-Store-Id`. Sin ella, todo igual que
  antes; con ella tiene que ser el negocio de la persona o la API responde 409
  `store_context_mismatch` sin aplicar nada (`store_context.py`). El proxy de Next solo la
  reenvía; hoy la manda la sincronización. `X-Branch-Id` llega en la Fase 1 con `branches`.
- **Base sin conexión por negocio** (`tiendastock-<negocio>`; la sucursal se suma en la
  Fase 1 con la misma migración). Cada venta pendiente guarda `storeId` y `userId`. La
  sincronización manda `x-store-id` y solo envía las ventas de su negocio.
- **Migración en el equipo** (una vez, antes de cualquier envío): copia las ventas sin
  enviar de `tiendastock-offline` con el negocio y la persona de la sesión, copia el
  catálogo para poder vender sin internet y borra la base vieja solo después de comprobar
  que todas las ventas están en la nueva. Se puede repetir sin duplicar ni retroceder.
- **Ensayo con el backup**: `scripts/rehearse-migration.sh <backup.dump>` restaura el
  backup en una base desechable con la misma imagen de Postgres, construye el backend con
  el código actual, migra dos veces y compara filas por tabla y por negocio, stock, ventas,
  caja, lotes y personas por rol (`apps/backend/scripts/rehearse_migration.py`). Se niega a
  correr contra otra base. El backup se saca en el servidor con
  `docker exec <db> pg_dump -U postgres -d postgres -n public -Fc > backup.dump`.
- **Capturas "antes"**: ya existía la línea base visual (17 pantallas × 5 tamaños, se
  guarda en el CI). Se le sumó la regla de §9: **ninguna pantalla de un negocio sin la
  función dice "sucursal"**.

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Ventas sin conexión de un negocio enviadas con la sesión de otro (hoy se aplicarían al negocio equivocado) | Base por negocio + `x-store-id` en cada envío: la API rechaza, la venta queda pendiente y se envía al volver a su negocio |
| Una pestaña vieja descarga el catálogo de otro negocio a la base equivocada | La descarga también manda `x-store-id` |
| Equipo sin internet justo al actualizar: la base nueva estaría vacía y no se podría vender | La migración copia el catálogo; la primera descarga completa quita lo que no sea del negocio |
| Ventas que quedaban "enviando" para siempre si la página se cerraba a mitad del envío (ya pasaba) | Al abrir vuelven a "pendiente"; el servidor no las duplica (reconoce su id) |
| Otra pestaña con la versión anterior sigue usando la base vieja | La base vieja se borra sin esperar; si la otra pestaña vuelve a crearla, la siguiente carga la migra de nuevo |
| Restaurar un backup de Supabase en otra base choca con roles y permisos | El ensayo usa la misma imagen y restaura solo `public`, sin dueños ni permisos (no cambian los datos) |
| **Pendiente para la Fase 1:** una venta sin conexión de la persona A enviada cuando ya entró B en el mismo equipo queda a nombre de B (como hoy) | La venta ya guarda `userId`. En la Fase 1, con membresías, la API aceptará ese autor solo si es miembro de esa sucursal y guardará también quién la envió (`synced_by`) |

### 14.2 Fase 1a: sucursales en la base (2026-12-23)

- **Migración 056**: tabla `branches` (con `kind`, `timezone`, una sola Principal por
  negocio y `UNIQUE (store_id, id)` para las FK compuestas). Cada negocio recibe su
  **Principal** con su dirección y teléfono. `branch_id NOT NULL` con FK compuesta
  `(store_id, branch_id) → branches(store_id, id)` en las 13 tablas de §10; las filas
  existentes quedan en la Principal de su negocio. La jornada pasa a ser única por
  `(branch_id, business_date)`.
- **Se verifica sola**: al final cuenta que cada negocio tenga exactamente una
  Principal, que ninguna tabla haya ganado o perdido filas y que ninguna fila nombre la
  sucursal de otro negocio; si algo no cuadra, aborta y no queda nada (una transacción).
  Se puede correr dos veces y se puede bajar (se niega si ya hay dos jornadas del mismo
  día en un negocio, porque perdería la regla).
- **Sucursal implícita** (`branch_defaults.py`): ningún caso de uso cambió. Antes de cada
  guardado, un negocio nuevo recibe su Principal en la misma transacción y lo que se
  guarda sin sucursal va a **la única sucursal activa** del negocio. Si hay varias activas
  no se adivina: error. En Postgres un trigger aplica la misma regla a lo que no pasa por
  la app.
- **Ensayo con el backup de producción**: 055 → 056 en 0,8 s, las 2 tiendas con su
  Principal, las 13 tablas en su sucursal, mismas filas y mismos totales (stock, ventas,
  caja, lotes, personas). El ensayo ahora revisa sucursales (`check_branches`).
- **Pruebas**: la suite completa pasa **sin cambiar ningún test existente** (SQLite y
  Postgres), el test de contrato sigue igual (la API no cambió), tests nuevos de la
  sucursal implícita y de la migración con el trigger contra Postgres real (en el CI). En
  el stack local: registro real de un negocio nuevo y un día completo (productos, stock,
  lotes, lugares, caja, venta, venta sin conexión, anulación, reapertura y cierre, CSV,
  descargas, pedido del catálogo): todo quedó en su Principal.

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Durante el despliegue el contenedor anterior (sin `branch_id`) podría seguir guardando unos segundos y fallar con `NOT NULL` | Trigger `fill_branch_id` en Postgres: llena la sucursal si falta. Las apps sin conexión además reintentan |
| Un negocio creado por el código anterior en esa ventana quedaría sin Principal | El trigger y la app le crean la Principal la primera vez que la necesita |
| Con varias sucursales, una fila sin sucursal terminaría en la Principal en silencio (venta en el local equivocado) | La regla solo completa si hay **una** sucursal activa; con más, rechaza. La Fase 3 pasa la sucursal activa explícita |
| SQLAlchemy no garantiza el orden de los INSERT entre tablas sin `relationship()`: la Principal podía insertarse antes que su negocio | La Principal se inserta justo después de la fila del negocio (`after_insert`), en la misma conexión |
| La migración espera detrás de un backup o una consulta larga y deja en fila a todas las demás | `lock_timeout = 15s`: falla limpia y se reintenta al reiniciar el contenedor |
| Supabase expone funciones de `public` | `REVOKE` de la función a `PUBLIC`, `anon` y `authenticated`; la tabla nueva queda con RLS como todas (`rls_lockdown`) |
| Índices nuevos que nadie usa todavía | Se dejan para la Fase 3, con las consultas por sucursal (§10) |
| **Volver a la imagen anterior dejaba la API reiniciándose sin parar**: su `alembic upgrade head` no conoce la 056 y `set -e` corta el arranque (reproducido) | `scripts/migrate_on_start.py` (PR aparte, **desplegado antes que la 1a**): si la base es más nueva que el código, avisa y arranca. Probado: el código anterior arranca sobre la 056 y un día completo (incluido registrar un negocio) funciona; el trigger pone todo en la Principal |

**Despliegue de la 1a**: primero el arreglo del arranque (`migrate_on_start.py`), solo, para
que la versión a la que se volvería ya lo tenga. Después: backup (como en la Fase 0); la
API migra al arrancar; luego
revisar en producción que cada negocio tenga su Principal y que no haya filas sin
sucursal (las mismas consultas del ensayo). Vuelta atrás: el código anterior funciona con
la 056 aplicada (el trigger completa `branch_id`), así que no hace falta bajarla.

### 14.3 Fase 1b: stock por sucursal (2026-12-23)

- **Migración 057**: tabla `product_stock` (PK `(product_id, branch_id)`, `quantity >= 0`,
  `min_stock >= 0`, `version` para la 1d, FK compuesta a la sucursal del mismo negocio,
  `ON DELETE CASCADE` con el producto). Copia `products.stock` y `min_stock` de **todos**
  los productos (también los borrados, por si se restauran) a la Principal. Una
  transacción, se puede correr dos veces, se verifica sola (filas, cada producto con su
  fila e igual valor, totales por negocio) y aborta sin dejar nada si algo no cuadra. Antes
  de copiar revisa que no haya stock negativo y lo dice claro. Bajarla se niega si hay
  stock en una sucursal que no es la Principal.
- **Escritura doble con un trigger (mejora sobre el plan):** en vez de tocar cada caso de
  uso, la base copia cada cambio de `products.stock`/`min_stock` a la fila de la Principal
  **en la misma sentencia** (`AFTER INSERT OR UPDATE OF stock, min_stock`). Así quedan
  cubiertos todos los caminos (venta, anulación, ajuste, sincronización, CSV, catálogo de
  ejemplo, SQL a mano) **y el código anterior si se vuelve atrás**. `version` sube solo
  si el número cambió. Los tests crean el mismo trigger (SQLite y Postgres) con
  `create_all`: prueban lo mismo que corre en producción. En la Fase 3, los cambios de
  otras sucursales escriben `product_stock` directo; los de la Principal siguen pasando
  por `products.stock` hasta contraer (Fase 6), que borra el trigger.
- **`STOCK_READ_SOURCE=legacy|branch`** (por defecto `legacy`, en `docker-compose.yml`):
  cambia de dónde se **lee**: lista, búsqueda, filtros (disponible, bajo, agotado), orden,
  Vender, bajo stock de Inicio, detalle, lotes, catálogo público, sincronización y CSV. Un
  solo lugar (`stock_source.py`). Sin fila, el stock es 0 y el mínimo el del producto. Las
  escrituras y sus controles ("stock insuficiente") siguen sobre `products.stock`: el
  trigger copia en la misma sentencia, así que es el mismo número. Cambiarla solo necesita
  recrear el contenedor de la API (sin imagen nueva).
- **Conciliación** (`stock_reconciliation.py`), solo avisa, no corrige: producto sin fila
  en la Principal, stock o mínimo distinto, negocio sin Principal, fila con el producto
  de otro negocio y lotes de una sucursal que suman más que su stock. Corre **cada día a
  las 08:20 UTC** (una línea JSON en el log, `"event":"stock_reconciliation"`, solo ids) y
  a mano con `python -m scripts.reconcile_stock` (sale con código 1 si algo no cuadra).
  El ensayo de migraciones la corre también (`check_product_stock`).
- **Ensayo con el backup de producción**: 055 → 056 → 057 en 0,75 s, segunda corrida sin
  cambios; 63 productos y 63 filas en la Principal; stock total igual (502 = 502);
  conciliación en 0.
- **Pruebas**: la suite completa pasa **sin cambiar ningún test existente** en SQLite y
  Postgres, y también con `STOCK_READ_SOURCE=branch`. Tests nuevos: cada camino del stock
  deja las dos tablas iguales; `branch` se usa en todas las lecturas (con valores
  distintos a propósito en las dos tablas, para que un lugar que lea la vieja falle);
  conciliación de cada tipo de diferencia; migración 057 contra Postgres (copia, trigger
  para código que no sabe de `product_stock`, repetir, bajar, negarse, abortar con stock
  negativo, RLS y permisos de la función). Stack local: un día completo (alta, ajuste,
  mínimo, venta, venta rechazada por stock, venta y ajuste sin conexión, producto desde el
  celular, CSV, anulación, borrado) con `legacy`, otro con `branch` (lo que se ve es
  idéntico en las dos) y **otro con la imagen anterior sobre la 057**: arranca, vende, y
  el trigger copió todo (conciliación en 0).

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Olvidar un camino que cambia el stock (hay 6: repositorio, 2 de sincronización, CSV, catálogo de ejemplo, seeds) | Trigger en la base: ningún camino tiene que acordarse |
| Volver al código anterior deja `product_stock` desactualizado | El trigger vive en la base: el código anterior también queda copiado (probado) |
| Una venta entre la copia y la creación del trigger se pierde en `product_stock` | La migración toma `products` en modo `SHARE ROW EXCLUSIVE` (las ventas esperan < 1 s) y crea el trigger antes de copiar |
| Datos viejos con stock negativo harían fallar la copia con un error confuso | Revisión previa con mensaje claro; aborta sin dejar nada |
| El ORM guarda en memoria el producto ya leído y mostraría un stock viejo en modo `branch` | El stock se lee como columna aparte en cada consulta, nunca del objeto en memoria |
| Filtros por stock en `branch` sin índice | A estos volúmenes no importa (subconsulta por PK); los índices por sucursal van en la Fase 3 con sus consultas |
| La función del trigger expuesta por la API pública de Supabase | `REVOKE` a `PUBLIC`, `anon` y `authenticated` (probado); la tabla queda con RLS como todas |
| Conciliación con datos de personas en el log | Solo cuenta y muestra ids de productos (probado) |

**Despliegue de la 1b**: backup (como siempre); la API migra al arrancar (056 → 057);
luego, en el contenedor de la API, `python -m scripts.reconcile_stock` debe dar
`"problems": 0`. `STOCK_READ_SOURCE` queda en `legacy`. Revisar la línea
`stock_reconciliation` del log unos días; con todo en 0, pasar a `branch` (recrear el
contenedor) y observar. Vuelta atrás: el código anterior funciona con la 057 aplicada (el
trigger sigue copiando), así que no hace falta bajarla.

**Desplegada y verificada (2026-12-23):** 057 aplicada, 63 productos y 63 filas, stock 502 =
502, conciliación en 0. Prueba en la app (alta, ajuste, mínimo, venta, venta rechazada,
venta sin conexión, dos anulaciones, borrado): las dos tablas iguales en cada paso
(versión 7 = 7 cambios). Como las dos tiendas todavía son de prueba, no se esperan días:
`docker-compose.yml` pasa a `branch` por defecto (PR aparte). `legacy` sigue disponible
como vuelta atrás con solo definir la variable.

### 14.4 Fase 1c: membresías, permisos y autor de la venta (2026-12-23)

- **Migración 058**: tabla `memberships` (`UNIQUE (user_id, store_id)`, rol `owner |
  manager | cashier` con `CHECK`, `is_active`, `last_used_at` para la Fase 2) y
  `membership_branches` (FK compuestas: la membresía y la sucursal son del mismo
  negocio). Copia una membresía por persona con negocio (rol y estado iguales); los
  cajeros quedan en la Principal y el Dueño sin filas (ve todas). Agrega
  `sales.synced_by_user_id`. Una transacción, se puede repetir, se verifica sola (cada
  persona con su membresía igual, cajeros con sucursal, ningún negocio pierde su dueño
  activo) y aborta sin dejar nada. Antes revisa que no haya roles desconocidos. Bajarla
  se niega si una persona ya está en varios negocios (Fase 2).
- **Escritura doble con un trigger** (igual que la 1b): cada cambio de `users.store_id`,
  `role` o `is_active` se copia a la membresía en la misma sentencia. Cubre registro,
  invitaciones, cambio de rol y de estado, plataforma, SQL a mano y el código anterior
  si se vuelve atrás (probado con la imagen de la 1b sobre la 058). Si cambia el negocio
  de una persona (hoy no pasa), la membresía anterior queda inactiva, no se borra.
- **Permisos en vez de roles** (`store_permissions.py`): cada ruta pide un permiso
  (`catalog.edit`, `stock.adjust`, `cash.open_close`, `sales.void`, `reports.view`,
  `people.manage`, `store.manage`, `billing.manage`…). Hoy el Dueño tiene todos y el
  Cajero ninguno, así que **nada cambia**: las mismas 50 rutas, la misma respuesta 403
  (un test congela la lista, ruta por ruta). El Encargado ya está definido pero no se
  puede asignar hasta la Fase 3.
- **`MEMBERSHIP_READ_SOURCE=legacy|membership`** (por defecto `legacy`, en
  `docker-compose.yml`): de dónde sale el negocio, el rol y el estado en cada petición.
  En `membership`, una cabecera `X-Store-Id` tiene que ser un negocio donde la persona
  tiene membresía; sin cabecera, su negocio de siempre. Una membresía inactiva no entra
  (como hoy con `users.is_active`). Cambiarla solo necesita recrear el contenedor.
- **Sucursal de la petición**: el contexto lleva la sucursal (sin cabecera, la Principal)
  y las sucursales permitidas (Dueño: todas). Una cabecera `X-Branch-Id` que no es una
  sucursal activa del negocio donde la persona trabaja da 409 `branch_context_mismatch`
  sin aplicar nada. La web todavía no la manda (Fase 3).
- **Autor de la venta sin conexión**: la web manda `sold_by_user_id` (quién vendió en el
  equipo). Si la envía otra persona del negocio, la venta queda a nombre de quien la hizo
  y `synced_by_user_id` guarda quién la envió; el detalle de la venta muestra "Enviada
  por". Solo se acepta si esa persona tiene (o tuvo) membresía en el negocio y puede
  vender en una sucursal activa; si no, la venta queda a nombre de quien la envía (como
  hoy) y se deja una línea en el log. Las apps viejas, sin el campo, siguen igual.
- **Conciliación** (`membership_reconciliation.py`), solo avisa: persona sin membresía,
  rol o estado distinto, membresía activa en otro negocio, cajero sin sucursal y negocio
  sin dueño activo. Corre **cada día a las 08:25 UTC** (`"event":"membership_reconciliation"`,
  solo ids) y a mano con `python -m scripts.reconcile_memberships`. El ensayo también
  (`check_memberships`). La parte común con la del stock quedó en `reconciliation.py`.
- **Ensayo con el backup de producción**: 055 → 058 en 0,96 s, segunda corrida sin
  cambios; 4 membresías; conciliación en 0.
- **Pruebas**: la suite completa pasa sin cambiar el comportamiento de ningún test
  existente en SQLite (829) y Postgres (842), y también con `MEMBERSHIP_READ_SOURCE=membership`
  y `STOCK_READ_SOURCE=branch` juntos. Tests nuevos: escritura doble en cada cambio,
  contexto en los dos modos, cabeceras de negocio y de sucursal, autor de la venta (otra
  persona, persona dada de baja, persona de otro negocio, cajero sin sucursal, cliente
  viejo), conciliación de cada diferencia y sin datos personales, migración 058 contra
  Postgres (copia, trigger para el código anterior, repetir, bajar, negarse, abortar con
  un rol desconocido, RLS y permisos de la función) y la web manda quién vendió aunque
  haya entrado otra persona. Stack local: cajero creado por invitación real, venta sin
  conexión del cajero enviada por el dueño (pantalla: autora la cajera, "Enviada por" el
  dueño), baja y alta del cajero; lo que se ve es **idéntico** en `legacy` y `membership`;
  la imagen de la 1b sobre la 058 arranca y sus cambios quedan copiados (conciliación en 0).

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Cambiar `require_owner` por permisos abre o cierra una ruta sin querer | Test que congela las 50 rutas con su permiso; comparación antes/después de todas las rutas (134) |
| Un camino que cambia personas no actualiza la membresía (hay 6: registro, invitación, rol, estado, plataforma, persona local) | Trigger en la base: ninguno tiene que acordarse, tampoco el código anterior (probado) |
| Alguien se registra entre la copia y el trigger | La migración toma `users` en modo `SHARE ROW EXCLUSIVE` y crea el trigger antes de copiar |
| Un rol raro en `users` haría fallar la copia o daría permisos de más | Revisión previa con mensaje claro; el trigger convierte un rol desconocido en cajero (nunca más permisos) y la conciliación lo avisa |
| Pasar a `membership` deja a alguien afuera | Antes, la conciliación tiene que dar 0; en `membership` lo que se ve es idéntico (probado); vuelta a `legacy` con solo recrear el contenedor |
| Una persona dada de baja vuelve a entrar con una cabecera `X-Store-Id` | La cabecera solo elige entre sus membresías; una inactiva no entra |
| Una venta sin conexión queda a nombre de otro negocio o de alguien inventado | `sold_by` solo se acepta con membresía en ese negocio y sucursal activa; si no, como hoy (a nombre de quien envía) y se avisa en el log |
| Perder quién vendió si la persona ya no trabaja ahí | La membresía inactiva sigue contando como autora (dejó de trabajar después de vender) |
| Una cabecera de sucursal de otro negocio aplica cambios ahí | 409 `branch_context_mismatch` antes de aplicar nada; sucursal inactiva o no asignada, igual |
| La función del trigger expuesta por la API pública de Supabase | `REVOKE` a `PUBLIC`, `anon` y `authenticated` (probado); tablas con RLS como todas |
| Datos de personas en el log de la conciliación | Solo cuenta y muestra ids (probado: ni nombres ni correos) |

**Quedó para después** (sin cambio visible hoy): invitar con sucursales
(`user_invitation_branches`, Fase 3), `/me/context` y elegir negocio al entrar (Fase 2/3),
dejar de escribir `store_id` en los datos de la cuenta de Auth (Fase 2) y separar
"cuenta suspendida" de "ya no trabaja aquí" en `users.is_active` (Fase 2).

**Despliegue de la 1c**: backup (como siempre); la API migra al arrancar (057 → 058);
luego, en el contenedor de la API, `python -m scripts.reconcile_memberships` debe dar
`"problems": 0`. `MEMBERSHIP_READ_SOURCE` queda en `legacy`. Con todo en 0 (y probado en
la app), pasar a `membership` (definir la variable y recrear el contenedor) y observar.
Vuelta atrás: el código anterior funciona con la 058 aplicada (el trigger sigue
copiando), así que no hace falta bajarla.

**Desplegada y verificada (2026-12-23):** 058 aplicada; 4 personas y 4 membresías,
conciliación de membresías y de stock en 0. Prueba en la app: venta en línea, baja y alta
del cajero (copiadas a su membresía), cajero vendiendo sin poder editar, y una venta sin
conexión del cajero enviada después desde la sesión del dueño: quedó a nombre del cajero
con "Enviada por" el dueño. Sin errores en el log. `docker-compose.yml` pasa a
`MEMBERSHIP_READ_SOURCE=membership` por defecto (PR aparte); `legacy` sigue disponible
como vuelta atrás con solo definir la variable.

### 14.5 Fase 1d: sincronización por sucursal (2026-12-23)

Sin migración de base de datos ni variables nuevas. Con 1 sucursal no cambia nada visible.

- **Sucursal con la que se entra**: el login y la renovación de la sesión devuelven
  `user.branch_id` (la misma que usa la API sin cabecera: la Principal o la primera donde
  trabaja la persona; `default_branch.py`). La web la guarda en la cookie de sesión, así
  que también la tiene **sin internet**. Si no se puede saber, no se manda y nunca corta
  el login.
- **Base sin conexión por negocio y sucursal** (`tiendastock-<negocio>-<sucursal>`). Cada
  venta guarda `branchId`. Con una sesión de antes (sin sucursal) se sigue usando la base
  por negocio hasta que la sesión se renueva (cada hora, sola).
- **Migración en el equipo**: al abrir la base de la sucursal, las ventas sin enviar o por
  revisar de la base por negocio se copian **tal cual, sin sucursal** (la API las registra
  donde siempre, la Principal: no se adivina en el equipo), y el catálogo si la base nueva
  está vacía. Después se sacan de la vieja las copiadas (comprobadas una por una) y se
  borra solo si quedó sin ventas. Se puede repetir sin duplicar.
- **Envío agrupado por la sucursal de cada venta** (`X-Branch-Id`), no por la de la sesión.
  Si la API responde 409 `branch_context_mismatch` (la persona ya no trabaja ahí), esas
  ventas quedan **por revisar** con un mensaje claro, nunca se borran (antes se habrían
  reintentado para siempre). El proxy de Next reenvía la cabecera.
- **En la API, todo lo del envío va a la sucursal de la petición** (`use_branch` en
  `branch_defaults.py`), aunque el negocio tenga varias (antes no se sabía dónde
  guardarlo). Las ventas en espera (modo consulta) se aplican en la sucursal del envío en
  que quedaron guardadas. El autor de una venta (`sold_by`) tiene que trabajar **en esa
  sucursal**.
- **Una venta o un ajuste de una sucursal que no es la Principal** queda en conflicto
  `branch_not_ready` (por revisar en el equipo): hasta la Fase 3 el stock vive en
  `products.stock` (= la Principal) y se descontaría en el lugar equivocado. Hoy no hay
  otras sucursales: es una defensa.
- **Stock dividido**: `product.upsert` sin `stock` ya **no toca el stock** (antes lo ponía
  en 0); un producto nuevo empieza en 0. Una app anterior que manda `stock` se convierte en
  un cambio (+/−) contra la Principal, registrado como movimiento `sync_stock_set`
  ("Ajuste desde el celular") con una línea en el log (`sync.legacy_stock_set`).
  `stock_movement.create` acepta `branch_id` (tiene que ser la del envío) y devuelve la
  versión del stock de la sucursal (`product_stock.version`).
- **Descarga por sucursal**: el `stock` y `min_stock` de cada producto son los de la
  sucursal de la petición (con `STOCK_READ_SOURCE=branch`; en `legacy`, `products.stock`),
  con `branch_id` y `stock_version` nuevos en el producto. Un producto llega también si
  **solo cambió su stock** ahí. Ventas y movimientos, solo de esa sucursal.
- **Cursor de la descarga**: la próxima empieza **2 minutos antes** del inicio de esta (un
  cambio de una transacción que empezó antes y terminó durante la descarga tiene una hora
  anterior y se perdía) y nunca antes de lo que pidió el equipo. Repetir lo de 2 minutos no
  cambia nada en el equipo.

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Un cajero podía ajustar el stock por la sincronización (`stock_movement.create` no pedía permiso) | Pide `stock.adjust`, igual que el resto de la API (probado) |
| Un `product.upsert` sin `stock` ponía el stock en 0 | Sin el campo no se toca (probado) |
| La descarga perdía un cambio guardado justo mientras corría (hora de la transacción anterior al cursor) | Cursor 2 minutos antes; nunca retrocede de lo pedido (probado) |
| Con 2 sucursales activas, una venta sin conexión no tenía dónde guardarse | La sucursal de la petición, en un solo lugar (`use_branch`) |
| Una venta de otra sucursal descontaría el stock de la Principal | Conflicto "por revisar" hasta la Fase 3; no se aplica nada (probado) |
| Una sucursal que ya no es de quien envía: reintento infinito | Las ventas quedan por revisar con mensaje claro (probado) |
| Sesiones de antes sin sucursal: la web no sabe qué base abrir | Sigue con la base por negocio; al renovarse la sesión, la migración en el equipo |
| Una pestaña vieja guarda una venta en la base por negocio mientras se migra | Se sacan solo las copiadas y la base se borra solo vacía; la próxima carga copia el resto (probado) |
| Adivinar en el equipo la sucursal de ventas viejas | Se mandan sin sucursal: decide la API (la Principal) |
| Apps viejas (pestañas con la versión anterior) | Sin cabecera ni campos nuevos siguen igual (probado); los campos de la respuesta solo se suman |

**Pruebas**: suite completa sin cambiar ningún test existente, en SQLite, en Postgres (885)
y con `STOCK_READ_SOURCE=branch` + `MEMBERSHIP_READ_SOURCE=membership` (871). Tests nuevos
del backend (`test_sync_branch_1d.py`, 20) y de la web (`branchDb.test.ts`, 11). Stack local:
la sesión trae la Principal (dueño y cajera); con la sesión de antes, la base por negocio se
mudó sola a la de la sucursal; una venta sin conexión del dueño quedó en la base nueva con
su sucursal y al volver internet llegó a la Principal con su movimiento de stock; la
descarga trae stock y versión iguales a la base; la cajera vende con cabecera y sin ella,
no puede ajustar stock por sync, y una sucursal inventada da 409 sin aplicar nada.

**Despliegue de la 1d**: no hay migración ni variables. Desplegar API y web juntas
(compose). Las sesiones abiertas siguen con la base por negocio hasta renovarse. Vuelta
atrás: la imagen anterior funciona igual; si un equipo ya movió sus ventas a la base por
sucursal y se vuelve atrás, esas ventas esperan en el equipo hasta volver a esta versión
(no se pierden).

### 14.6 Fase 2: una persona en varios negocios (2026-12-23)

Sin migración de base de datos ni variables nuevas. Necesita `MEMBERSHIP_READ_SOURCE=membership`
(producción ya está así); en `legacy` todo sigue como antes (una persona, un negocio). Con
una sola tienda no cambia nada visible.

- **Con qué tienda se entra** (`session_store.py`): la última que la persona eligió
  (`memberships.last_used_at`); si nunca eligió, la de siempre (`users.store_id`). Se salta
  una tienda donde ya no trabaja o bloqueada si tiene otra donde sí puede entrar. **Mejora
  sobre §6.1**: no hay pantalla "¿A qué tienda entras?" en cada login; recordar la última
  ya resuelve el caso (y al aceptar una invitación la tienda nueva queda elegida). El
  login devuelve `stores_count`.
- **Renovar nunca cambia de tienda**: la web manda la tienda de su sesión (`X-Store-Id`)
  al renovar y en cada petición (`apiRequest` y el proxy). Si en el PC se eligió otra, el
  celular sigue en la suya. Si esa tienda ya no sirve (baja, bloqueo), la renovación
  lleva a otra suya en vez de cerrar la sesión.
- **Cada petición usa el rol de su tienda**: dueño en una y cajero en otra no mezcla
  permisos (probado con Personas: 200 en una, 403 en la otra).
- **Ver y cambiar de tienda** (§11): `GET /me/memberships` y `POST /session/context`. No
  pasan por el contexto de una tienda (se puede salir de una bloqueada) pero siempre con
  sesión (test que lo congela). La web guarda la sesión nueva en la cookie
  (`/api/session/store`), borra las páginas guardadas para usar sin internet (eran de la
  otra tienda) y recarga todo.
- **Pantalla** (mockup M2): la hoja "Cambiar de espacio/tienda" lista las otras tiendas
  (con el rol de cada una; una bloqueada aparece con el motivo y no se puede elegir).
  Escritorio: el bloque de la tienda en la barra lateral la abre. Celular y tableta:
  franja fina "Estás en Tienda B · Cambiar". En Más: "Cambiar de tienda". Todo solo con
  2 o más tiendas.
- **Ventas sin conexión al cambiar**: antes se envía lo pendiente; si algo queda (sin
  internet o por revisar), se avisa y se cambia solo si la persona confirma. Cada tienda
  tiene su base sin conexión: lo que quedó espera ahí y se envía (o se revisa) al volver.
- **Invitar a quien ya tiene cuenta** (§6.3): ya no se niega; llega el mismo correo con
  "entra con tu cuenta de siempre". La pantalla de la invitación pide **su contraseña**
  (`/user-invitations/accept-with-password`, siempre la cuenta del correo invitado) o, si
  ya entró con ese correo (p. ej. con Google), un botón (`/accept-existing`). Queda en la
  tienda nueva con el rol invitado (un cajero, en la Principal) y entra a ella; sus otras
  tiendas no cambian. Ya parte de la tienda o dada de baja ahí: se dice claro.
- **Personas, dueños, avisos de cobro y Plataforma** leen las membresías: aparece quien se
  sumó desde otra cuenta, y el rol y el estado son de cada tienda.
- **Cajero en una tienda sin productos**: Inicio ya no le ofrece "Agregar productos".

**Decisión cambiada (sobre §3.5):** `users.is_active` **no** pasa a significar "cuenta
suspendida". Hoy solo copia la baja en la tienda de siempre (el trigger de la 058) y no
existe la suspensión de cuentas en la plataforma; si se tomara como suspensión, alguien
que dejó su única tienda nunca podría sumarse a otra. En `membership` el estado es solo el
de la membresía. Si algún día hace falta suspender cuentas, va en una columna propia.

**Lo viejo (`users.role`, `users.is_active`) para poder volver a `legacy`:** se sigue
escribiendo solo para quien está en un único negocio (ahí es lo mismo que su membresía).
Con varios negocios queda como estaba: si se escribiera, el trigger de la 058 copiaría ese
estado a la membresía de siempre (p. ej. volvería a dar de alta a alguien dado de baja
ahí). La conciliación compara lo viejo solo para quien está en un negocio y ya no cuenta
como problema estar en varios.

**Riesgos encontrados al implementar y cómo quedaron:**

| Riesgo | Mitigación |
|---|---|
| Otro equipo elige otra tienda y el celular cambia solo al renovar (con ventas pendientes de la anterior) | Renovar y cada petición llevan la tienda de la sesión de ese equipo (probado con 2 equipos en el stack local) |
| Quedarse afuera por una baja o un bloqueo en la última tienda elegida | Login y renovación pasan a otra tienda donde sí puede entrar; recargar lleva a la misma página en la otra tienda (probado) |
| Permisos de una tienda usados en otra | El rol sale de la membresía de la tienda pedida en cada petición |
| Salir de una tienda bloqueada | Ver y cambiar de tienda no pasan por el contexto de una tienda (pero piden sesión) |
| Ver datos de la tienda anterior después de cambiar (pantallas, caché, páginas sin internet) | Recarga completa y se borran las páginas guardadas; las bases sin conexión ya eran por tienda |
| Ventas sin enviar de la tienda anterior | Se envían antes de cambiar; lo que quede se avisa y espera en su base (probado) |
| Aceptar una invitación con otra cuenta | La API compara el correo de la cuenta con el invitado; con contraseña, inicia sesión solo con el correo invitado (probado) |
| Doble toque al aceptar | La membresía es única por persona y tienda: el segundo da "ya fue utilizada" |
| Alguien dado de baja en su única tienda no podría aceptar (no puede entrar) | Acepta con su contraseña sin entrar antes; el estado es el de cada membresía (probado) |
| Volver a `legacy` con personas en varias tiendas | Cambiar de tienda e invitar cuentas existentes se niegan en `legacy`; cada uno ve su tienda de siempre; el trigger no reactiva a nadie (probado) |
| Una sesión guardada apunta a una tienda que la API ya no acepta (409 `store_context_mismatch`) | La web renueva la sesión y vuelve a la página en una tienda válida |

**Quedó así a propósito:** quien se suma a otra tienda mientras tiene la sesión abierta ve
"Cambiar" cuando la sesión se renueva (máximo 1 hora) o al volver a entrar. Quien entra
solo con Google y ya no trabaja en ninguna tienda necesita crear una contraseña ("¿Olvidaste
tu contraseña?") para aceptar. `user_metadata.store_id` no se toca: solo nombra la tienda
de siempre y nunca se actualiza al cambiar, así que no hace daño. La app móvil (Expo) no
manda `X-Store-Id`: usa la última tienda elegida (con una sola, igual que siempre).

**Pruebas**: suite completa del backend en SQLite (904), Postgres (918) y con
`STOCK_READ_SOURCE=branch` + `MEMBERSHIP_READ_SOURCE=membership` (904); 33 tests nuevos
(`test_multi_store_phase2.py`) y la guarda de rutas con sesión. Web: 860 (nuevos: cambio de
tienda, aviso de ventas sin enviar, ruta de la cookie, cabecera de tienda, invitación con
cuenta). Stack local con Supabase real: la cajera de A invitada a B acepta con su
contraseña (la incorrecta se rechaza) y entra a B; la dueña de A acepta con su sesión
abierta y entra a B como cajera (sin Configuración); cambia a A y vuelve; el aviso de
ventas por revisar aparece y la venta espera en la base de B; dada de baja en B, al
recargar queda en la misma página en A sin cerrar sesión; renovar en el celular mantiene su
tienda aunque el PC eligió otra; conciliación en 0.

**Despliegue de la Fase 2**: no hay migración ni variables. Desplegar API y web juntas.
Revisar que `MEMBERSHIP_READ_SOURCE=membership`. Vuelta atrás: la imagen anterior funciona;
quien ya está en varias tiendas entra a su tienda de siempre y las invitaciones aceptadas
quedan guardadas para cuando se vuelva a esta versión.

### 14.7 Fase 3a: lo de un local es de su sucursal (2026-12-23)

Sin migración ni variables nuevas. Nada visible: todavía no se pueden crear sucursales
(3b). Con una sola sucursal todo es igual (suite completa sin cambiar lo que verifica).

- **Sucursal de cada petición**: el contexto (ya validado contra la membresía) la registra
  en la sesión de base de datos de esa petición (`set_request_branch`). Lo que se guarda va
  ahí (antes: "la única activa"), y lo que se lee "del local" es de ahí: stock y mínimo,
  jornada abierta y cierres, caja, ventas (listas, resúmenes, reportes, descargas),
  movimientos de stock, lotes y lugares. Una venta por su id se encuentra en todo el
  negocio. Sin contexto (catálogo público, tareas, scripts): la Principal y todo el
  negocio, como antes.
- **Stock de otra sucursal solo en `product_stock`** (`branch_stock.py`): cambios (+/−) con
  la condición `quantity >= -d` en el mismo `UPDATE` (bloquea esa fila; sucursales
  distintas no se esperan), fila creada recién cuando entra stock, `version` sube. La
  Principal sigue en `products.stock` + trigger: `legacy` sigue siendo su vuelta atrás, y
  el stock de las demás se lee siempre de `product_stock`.
- **Producto**: editarlo en otra sucursal no toca `products.stock` ni `min_stock` (son de la
  Principal); el mínimo va a la fila de esa sucursal. Creado en otra sucursal: su stock
  inicial queda ahí y 0 en la Principal.
- **Lotes por sucursal** (§6.5): FEFO, tope y consumos dentro de la sucursal; el consumo
  lleva la sucursal del lote.
- **Anular** devuelve el stock (y los lotes) a la sucursal **de la venta**, aunque se anule
  desde otra.
- **Sincronización**: ya no deja "por revisar" la venta o el ajuste de otra sucursal; usa el
  mismo camino que en línea (`update_stock`) con la sucursal del envío. La app anterior que
  fija `stock` sigue contra la Principal.
- Índices `(branch_id, …)`: siguen pendientes; las consultas filtran por `store_id` y
  sucursal sobre pocos datos. Se agregan cuando haya negocios con varias sucursales y
  volumen (se mide antes).

| Riesgo | Mitigación |
|---|---|
| Editar un producto desde otra sucursal escribe su stock en la Principal | `save` no toca `products.stock`/`min_stock` fuera de la Principal (test de mutación) |
| Anular desde otra sucursal devuelve el stock al lugar equivocado | `branch_id` de la venta (test de mutación) |
| Dos ventas a la vez en la misma sucursal dejan stock negativo | `UPDATE ... WHERE quantity >= -d` + `CHECK (quantity >= 0)` |
| Consultas sin sucursal con 2 sucursales abiertas (`MultipleResultsFound`) | Toda petición con sesión tiene sucursal; sin ella, solo caminos sin jornada |
| La sucursal de una petición queda para la siguiente | En producción cada petición tiene su sesión; los tests la limpian entre peticiones |
| `legacy` escondería el stock de otras sucursales | `legacy` solo elige la fuente de la Principal |

**Pruebas**: suite completa SQLite 934, Postgres 948, `branch` + `membership` 934, sin
cambiar ningún test salvo los dos de la 1d que fijaban "por revisar" para otra sucursal
(ahora verifican el comportamiento nuevo). Nuevo `test_branch_operations_3a.py` (14, en
`legacy` y `branch`): stock, mínimo, ajuste, venta sin fila, jornadas separadas, cierre de
una sola, anular desde otra, caja, lotes, lugares, venta sin conexión, catálogo público,
conciliación en 0 con dos sucursales.

### 14.8 Fase 3b: crear sucursales y elegir en cuál trabajar (2026-12-23)

Sin migración. Variable que ya existía: `MULTI_BRANCH_RELEASED` (apagada en producción:
mientras siga así, nada de esto se ve). Para una tienda hacen falta las dos cosas: el
interruptor global y la función en su plan o una fila manual (Plataforma → Funciones).

- **API `/branches`**: lista (el dueño ve todas, también las desactivadas, con cómo van
  hoy: caja, ventas, personas; los demás, solo las suyas activas), crear, editar,
  desactivar y activar. Solo el dueño (`store.manage`, en la prueba de permisos por ruta).
- **Crear y activar piden la función** y respetan su límite de sucursales activas (`None` =
  sin tope). La fila del negocio se bloquea (`SELECT … FOR UPDATE`): dos altas a la vez no
  pasan el límite (prueba en Postgres, verificada quitando el bloqueo). Nombre único sin
  importar mayúsculas.
- **Editar no pide la función** (también se puede nombrar la Principal).
- **Desactivar**: nunca la Principal; solo con 0 unidades de stock, caja cerrada y sin
  personas que trabajen solo ahí. Nunca se borra. Una pestaña que seguía en ella recibe
  `branch_context_mismatch` y la web renueva la sesión (va a la de siempre).
- **Sesión**: el login dice `branch_name` y `branches_count` (sucursales activas donde
  puede trabajar). La web manda `x-branch-id` (de su cookie) en cada petición y al
  renovar: renovar no cambia la sucursal del equipo; si ya no está disponible, entra a la
  de siempre sin cortar la sesión. `POST /session/context` acepta `branch_id` y no cambia
  a otra en silencio (409). Tras crear, activar o desactivar, la web vuelve a pedir la
  sesión (la franja lo muestra al toque).
- **Web**: Configuración → Sucursales (solo si la tienda tiene la función o ya tiene más
  de una; si no, ni el menú ni la URL existen), con agregar/editar/desactivar/activar y el
  aviso del límite. La hoja "Cambiar" lista las sucursales de la tienda (antes de cambiar
  envía lo pendiente y avisa si algo queda en el equipo, como al cambiar de tienda). La
  franja y la barra lateral dicen "Tienda · Sucursal" solo con 2 o más sucursales.
- **Catálogo público**: sus pedidos van a la Principal (elegir dónde retirar es 3d).
- Decisión: sin la función no se muestra la tarjeta "Multi-sucursal" de §6.4 (§9: nada
  nuevo a la vista sin la función). Quitar la función con sucursales abiertas (solo
  lectura) sigue en la Fase 5.

**Pruebas**: `test_branches_3b.py` (16: función global/tienda/vencida, límite, nombres,
solo el dueño, lista por persona, editar, Principal, stock/caja/personas, reactivar,
login/renovar/cambiar con sucursal, pedidos del catálogo con dos sucursales, dos altas a la
vez). Web: cabeceras de sucursal en `apiRequest`/proxy/renovación, cambio con sucursal,
la sección opcional, la hoja y la franja. Probado en la app local: crear Centro y Norte
(límite 3), cambiar a Centro, abrir su caja, cargar stock, vender (Principal sin cambios),
reglas de desactivar, renovar sin perder la sucursal; el cajero y la tienda B no ven nada.

### 14.9 Fase 3c: Encargado y personas por sucursal (2026-12-23)

Migración `060_user_invitation_branches` (tabla nueva y vacía; FK compuesta a
`branches(store_id, id)`, se borra con su invitación; idempotente, con bajada y probada en
Postgres). Sin variables nuevas: todo sigue detrás de `MULTI_BRANCH_RELEASED`.

- **Rol Encargado** (`manager`): solo si la tienda tiene `branch_manager_role` o
  `multi_branch` activo (si no, 403 y no sale correo). Lleva **sus** sucursales: abre y
  cierra caja, movimientos, ajusta stock, anula ventas y ve reportes. No toca productos,
  precios, personas, sucursales ni configuración. En otra sucursal recibe 409 como todos.
- **Anular**: el Encargado (y el cajero con su permiso) nunca anula una venta de otra
  sucursal (`VoidRights.branch_ids`, mensaje "Esta venta es de otra sucursal…").
- **Personas por sucursal**: `PUT /users/{id}/branches` (`people.manage`): al menos una,
  todas activas y del negocio; el Dueño ve todas (409). Las desactivadas se conservan en
  `membership_branches` pero no se listan. Vale desde su próxima petición.
- **Invitaciones**: `branch_ids` al invitar (se validan antes de mandar el correo). Al
  aceptar (cuenta nueva o existente) la membresía queda en esas sucursales; si alguna se
  cerró, entra a las que siguen activas, y si no queda ninguna, a la Principal. Invitar a
  un Dueño ignora las sucursales.
- **Sesión**: `branch_is_primary`. La franja dice "Tienda · Centro" también para quien
  trabaja en una sola sucursal que no es la Principal.
- **Web**: Usuarios muestra dónde trabaja cada uno (con 2+ sucursales), menú "Hacer
  encargado / Hacer cajero" (solo con la función) y "Sucursales…" (casillas, nunca
  ninguna). Invitar: opción Encargado y "Dónde trabajará". Permisos de la web: el
  Encargado ve Caja, Ajustar stock, anular y reportes; no ve Configuración ni editar
  productos. Correo de invitación con "Encargado".
- Riesgo cuidado: los cajeros de las 2 tiendas en producción siguen igual (sin la función
  no aparece nada; sus membresías ya están en la Principal desde la Fase 2).

**Pruebas**: `test_people_branches_3c.py` (13) y `test_migration_060` (Postgres). Verificado
quitando la regla de otra sucursal, el chequeo del rol y el guardado de sucursales: las
pruebas fallan. Web: permisos del Encargado, Usuarios con sucursales, invitar a una
sucursal, ajustar stock como Encargado. Probado en la app local: pasar a una cajera a
Centro y hacerla Encargada (entra a "Tienda · Centro", ajusta stock solo ahí, no ve
Configuración), invitar a un cajero a Principal y Centro, aceptar desde Mailpit y ver las
dos sucursales en "Cambiar".

### 14.10 Fase 3d: reportes, pedidos y stock por sucursal (2026-12-23)

Sin migración ni variables nuevas (todo detrás de `MULTI_BRANCH_RELEASED` y la función).

- **Reportes de todas las sucursales**: `GET /reports/sales?branch=all` y las descargas de
  ventas, movimientos de stock y de caja. Solo el dueño (403 para los demás) y solo con
  Reportes consolidados, incluida en Multi-sucursal (D-B7). Esas rutas GET olvidan la
  sucursal de la petición (`clear_request_branch`) y leen todo el negocio; sin el
  parámetro, todo igual que antes (la sucursal de la sesión). El reporte trae `by_branch`
  (cada sucursal activa, también en 0, y las cerradas que vendieron en el rango).
- **CSV**: con `branch=all` se agrega la columna `branch` (nombre de la sucursal; se usó el
  mismo estilo en inglés de las demás columnas en vez de `sucursal`). Sin el parámetro, el
  archivo es el mismo de siempre.
- **Web, Reportes**: "Centro | Todas las sucursales" en Ventas y Descargas
  (`?sucursal=todas`; las demás secciones vuelven a la sucursal de la sesión), tarjeta
  "Por sucursal". Con todas juntas no se muestra el conteo de anuladas (es por sucursal).
- **Arreglo encontrado**: las descargas (proxy de CSV de la web) no mandaban
  `x-store-id`/`x-branch-id`: salían de la tienda o sucursal por defecto, no de la elegida
  en el equipo. Ahora las mandan, como `apiRequest`.
- **Catálogo**: con 2+ sucursales activas y Multi-sucursal, el catálogo ofrece
  `pickup_branches` y la barra "Recoges en"; la elección vive en una cookie por catálogo
  (`sf_pickup_<slug>`, los enlaces no cambian). El stock que ve el cliente y el control
  "ya no disponible" del pedido son de esa sucursal (`use_branch`), y el pedido queda en
  ella. Una sucursal que se cerró: al mirar, la Principal; al pedir, 400. Con una sola
  sucursal no se lee la cookie ni cambia nada (las 2 tiendas en producción).
- **Pedidos**: cada sucursal ve y atiende los suyos (lista, conteos, cambiar estado o
  pago: 404 en otra). El dueño cambia de sucursal para ver los de otra (una vista de todas
  queda para después).
- **Producto**: "Stock por sucursal" en el detalle (dueño, 2+ sucursales;
  `GET /branches/stock/{id}`), con la de la sesión marcada. La Principal sale de donde lee
  la app (`STOCK_READ_SOURCE`).
- **Índices `(branch_id, …)`**: no se agregan todavía. Con los volúmenes actuales las
  consultas por sucursal filtran primero por `store_id` (ya indexado); revisar con
  `EXPLAIN` cuando una tienda tenga varias sucursales con miles de ventas.
- **Visto aparte (no es de sucursales)**: las descargas con `from_date/to_date` convierten
  el día a UTC, no a la hora de Bolivia: una venta después de las 20:00 sale en el archivo
  del día siguiente. Ya pasaba en producción. **Arreglado** (`fix/csv-store-timezone`): las
  descargas usan la zona horaria de cada tienda (`stores.timezone`), igual que Reportes.

**Pruebas**: `test_branch_reports_3d.py` (8: reportes por sucursal y juntas, función y
dueño, CSV con columna, catálogo con y sin la función, pedido en la sucursal elegida con su
stock, sucursal cerrada, stock por sucursal). Verificado quitando el olvido de la sucursal,
el filtro de pedidos y la sucursal del pedido: las pruebas fallan. Web: parámetros y
enlaces de "todas", permiso de ver todas, la barra/cookie del catálogo, el pedido con
sucursal, el stock por sucursal. Probado en la app local: Reportes de todas (Principal Bs
86 + Centro Bs 16), CSV con `branch`, stock por sucursal del producto, catálogo en Centro
con su stock y un pedido que llega solo a Centro; el catálogo de una tienda con una
sucursal no cambia.

### 14.11 Fase 4: transferencias y stock de sucursales — diseño (2026-12-24)

**Por qué se amplió.** Al activar Multi-sucursal en una tienda real se vio que: (1) los
productos ya son del negocio (las sucursales nuevas tienen toda la lista, con fotos, en 0),
pero cargar el stock de una sucursal nueva hoy es producto por producto; (2) importar el
CSV de productos no sirve para eso (solo crea productos; los códigos repetidos se
rechazan); (3) cuando se quita o vence la función, las sucursales extra **siguen
vendiendo**. Por eso la Fase 4 suma la carga por CSV (4c) y adelanta el solo lectura (4d).

**4a. Transferencias en la API (sin pantallas).**

- Tablas (migración 061, nuevas y vacías):
  - `stock_transfers`: `number` (T-0001, único por negocio), `from_branch_id`,
    `to_branch_id` (FK compuestas a `branches`, `CHECK` distintas), `status`
    (`draft | sent | received | cancelled`, `CHECK`), nota, quién y cuándo de cada paso,
    `client_key` opcional (único por negocio).
  - `stock_transfer_items`: producto (único por transferencia), `quantity > 0`,
    `quantity_received` (`0..quantity`, al recibir) y `difference_reason`
    (`missing | damaged | other`, obligatorio si llegó menos).
  - `stock_transfer_item_batches`: de qué lote salió cada parte (`source_batch_id`,
    `expires_on`, `alert_days`, cantidad). Lo que no está en filas es la parte "sin lote".
- Pasos, **cada uno una transacción**:
  - **Borrador** en la sucursal de la petición (origen). No toca stock. Se edita o se
    cancela. `client_key`: un doble toque devuelve el mismo borrador.
  - **Enviar**: bloquea la transferencia (`FOR UPDATE`); los productos se procesan **en
    orden de `product_id`** (las ventas y anulaciones también, desde 4a: nunca se cruzan
    los bloqueos); cada uno sale del origen por el mismo camino que una venta
    (`update_stock`, `transfer_out`, lotes por FEFO) y se guarda de qué lotes salió. Si
    algo no alcanza, 409 y no sale nada.
  - **Recibir** en la sucursal destino, con lo que llegó de cada producto (por defecto,
    todo). Entra `transfer_in` con lo recibido y se crean en destino lotes con **las
    mismas fechas**; lo que falta se descuenta primero de la parte "sin lote" y después
    del lote que vence **más tarde** (§6.6 v2) y queda en el ítem con su motivo.
    **Decisión:** la diferencia no es un movimiento de stock (ninguna sucursal tuvo esas
    unidades): queda en la transferencia y sale en su detalle y en un reporte de
    diferencias.
  - **Cancelar** un borrador (sin stock) o una enviada no recibida: vuelve al origen
    (`transfer_cancel`) **a los mismos lotes**.
  - **Idempotentes**: repetir un paso ya hecho devuelve la transferencia tal cual (sin
    descontar dos veces); un paso imposible (recibir una cancelada) es 409.
- Permisos (§5): `transfers.send` (crear, editar, enviar, cancelar; Dueño y Encargado
  de la sucursal origen) y `transfers.receive` (Dueño y Encargado de la destino; Cajero si
  el dueño se lo da, D-B3). La API revisa la sucursal, no solo el rol.
- Función: crear, editar y enviar piden `transfers` (incluida en Multi-sucursal, D-B7).
  **Recibir y cancelar lo que está en camino se puede siempre** (§6.10), aunque se quite
  la función.
- Protecciones nuevas: no se desactiva una sucursal con transferencias en camino o en
  borrador, y no se borra un producto que está en camino.
- Lista por sucursal (entrantes / salientes / estado, paginada) y un resumen para Inicio
  ("2 por recibir").

**4a hecho (2026-12-24).** Migración 061 (3 tablas vacías). `POST/PUT/GET
/stock-transfers`, `/{id}/send`, `/{id}/receive`, `/{id}/cancel`, `/summary` (lista por
`box`: `incoming`, `outgoing`, `all`, con `missing` para "Con diferencia"). Movimientos
nuevos: `transfer_out`, `transfer_in`, `transfer_cancel` (con "T-0001 a Centro" como
motivo). `transfers.send` / `transfers.receive` (Encargado: los dos; Cajero: recibir si
el dueño lo da). Encontrado al implementar: las ventas y anulaciones bloqueaban sus
productos en el orden del carrito. Ahora `batch_update_stock` primero bloquea las filas de
stock en orden de `product_id` y después cambia en el orden de siempre: una venta y una
transferencia nunca se esperan en cruz, y lo que recibe la sincronización no cambia (un
primer intento que reordenaba los cambios lo rompía: lo detectó la prueba de contrato). Una
prueba en Postgres manda dos "Enviar" a la vez: el stock baja una vez (sin el bloqueo
bajaba dos).

**4b. Pantallas** (Productos → Transferencias): crear (buscar productos, cantidades con
el stock del origen a la vista), enviar, recibir con diferencias, cancelar, detalle con
quién y cuándo; "en camino" en "Stock por sucursal" del producto; aviso en Inicio de la
sucursal destino; etiquetas de los movimientos nuevos.

**4b hecho (2026-12-24).** Menú lateral y Más → Transferencias (solo con Multi-sucursal o
con algo en camino; el número es lo que hay por recibir); Por recibir · Enviadas · Todas;
Nueva (la fila en rojo si se pide más de lo que hay y no se envía; si el envío falla el
borrador queda guardado); detalle con historial, lotes, Recibir (lo que llegó y por qué
faltó) y Cancelar; aviso en Inicio de la sucursal destino; "+N en camino" en Stock por
sucursal; "Transferencia T-0001 a Centro" en los movimientos; Configuración → Personas →
"Recibir transferencias" para el cajero. API nueva para esto: `GET
/stock-transfers/destinations` (todas las sucursales activas: el Encargado de Centro envía
a la Principal aunque no la vea en Sucursales), `can_send` en `/summary`, `in_transit` en
`/branches/stock/{id}`. Riesgo cuidado: las tiendas con una sola sucursal no hacen ninguna
llamada nueva (el dueño con 1 sucursal no pregunta por transferencias). Encontrado al
probar en la app: la lista (servidor, UTC) mostraba otra hora que el detalle; ahora las dos
usan la hora de Bolivia, como el resto del panel.

**4c. Cargar stock de una sucursal por CSV**: archivo `codigo,cantidad` (SKU o código
QR), vista previa con errores por fila, se aplica **todo o nada** en una transacción, como
`stock_load` en la sucursal elegida (en orden de `product_id`). Nunca crea productos. Para
mercadería que llega del proveedor directo a una sucursal; si sale de otra, es una
transferencia.

**4c hecho (2026-12-24).** Transferencias → **Cargar por CSV** (Dueño o Encargado, con
Multi-sucursal): se elige el archivo, la web lo lee (`,` o `;`, comillas, títulos
opcionales; hasta 1000 filas) y `POST /stock-loads` revisa cada fila (código inexistente,
de dos productos, desactivado, repetido, cantidad fuera de 1..100000) con lo que hay y lo
que quedará. Solo si ninguna fila tiene error, `apply=true` suma todo en una transacción
(`stock_load`, "Carga por CSV", filas bloqueadas en orden de `product_id`); la API vuelve a
revisar al aplicar. Se suma, nunca se fija un número: así no pisa una venta que pasó
mientras tanto.

**4c, una sola vez (2026-12-24, migración 062).** El riesgo de sumar dos veces quedó
resuelto, no solo avisado:
- **Reintento seguro:** la vista previa da una clave (`load_key`) y la carga la manda.
  `stock_loads` guarda la clave en la misma transacción que el stock, antes de sumar
  (`INSERT … ON CONFLICT DO NOTHING`). La misma clave otra vez (se cortó la red y se tocó
  "Reintentar", o dos toques a la par) no suma y responde `already_applied`. Si va a la
  par, la segunda espera a la primera (prueba en Postgres). Una clave de otro archivo, otra
  sucursal u otro negocio da 409.
- **Aviso de archivo repetido:** la huella (sha256 de producto:cantidad ordenados; el orden
  y SKU o código de barras no la cambian) del mismo contenido en la misma sucursal en los
  últimos 7 días muestra "Este archivo ya se cargó el …" y pide "Sí, sumar otra vez"
  (`confirm_repeat`), porque a veces repetir es a propósito (el pedido de cada semana).
- Pruebas: `test_stock_load_once.py` (ambos modos de stock) y
  `test_migration_062_stock_loads.py`. Quitar la clave hace fallar 6.

**4d. Solo lectura al quitar o vencer Multi-sucursal** (§6.10, D-B9): las sucursales
extra no abren caja, no venden en línea, no reciben stock ni ajustes; sí se aceptan las
ventas sin conexión hechas antes del cambio, y se pueden recibir o cancelar las
transferencias en camino; sus datos siguen en los reportes y el dueño las puede ver.

**4d hecho (2026-12-24).** `presentation/branch_guard.py`: una sucursal que no es la
Principal, sin Multi-sucursal activa (fila vencida o quitada, o `MULTI_BRANCH_RELEASED`
apagado), responde 403 `branch_read_only` con un mensaje claro en: abrir y reabrir caja,
vender en línea, movimientos de caja, ajustar stock, importar productos, cargar por CSV y
crear un producto **con** stock inicial (sin stock sí: el producto es del negocio). Lista
cerrada de rutas, a propósito: un bloqueo por defecto (como el de la suscripción) trabaría
cambiar de sucursal, cerrar la caja o la sesión. Sigue funcionando: cerrar la caja abierta,
recibir o cancelar lo que viene en camino, la sincronización de ventas sin conexión, los
reportes, ver y desactivar la sucursal. `GET /stock-transfers/summary` trae
`branch_read_only` (la misma regla) y la web muestra una franja arriba de todo en esa
sucursal. La Principal nunca cambia: las tiendas de una sola sucursal no se enteran.
Volver a dar la función la desbloquea al momento (sin caché).

Riesgo que queda, aceptado: un teléfono sin conexión puede seguir vendiendo mientras su
caja siga abierta, y esas ventas se aceptan al sincronizar (nunca se pierde una venta).
Está acotado: la sincronización pide la caja abierta y la caja no se puede volver a abrir;
el dueño la puede cerrar. Pruebas: `test_branch_read_only_4d.py` (ambos modos de stock;
quitar la regla hace fallar 10). Las pruebas de 3a y 3d dan la función, porque ahí las
sucursales trabajan.

**Riesgos y mitigaciones**

| Riesgo | Mitigación |
|---|---|
| Descontar dos veces por doble toque o reintento | Estados con `FOR UPDATE` en la transferencia; repetir un paso hecho no hace nada; `client_key` al crear |
| Bloqueos cruzados entre una transferencia y una venta | Toda escritura de varios productos va en orden de `product_id` (ventas, anulaciones, transferencias, carga por CSV) |
| Stock negativo o creado | El mismo `update_stock` de las ventas (condición en el `UPDATE`, `CHECK (quantity >= 0)`); transacción por paso; pruebas de suma: origen + destino + diferencias = lo que había |
| Lotes que se pierden o se inventan | `stock_transfer_item_batches`; la suma de lotes nunca supera el stock de la sucursal (prueba); cancelar devuelve a los mismos lotes |
| Una venta sin conexión del origen choca con lo enviado | Ya existe: la sincronización la deja "por revisar" si no alcanza; nunca stock negativo |
| Sucursal desactivada o producto borrado con algo en camino | Se bloquea desactivar y borrar mientras haya algo en camino |
| Quitar la función con mercadería en camino | Recibir y cancelar siguen permitidos (§6.10) |
| Rendimiento con muchos productos | Una transferencia: hasta 300 productos, una transacción; listas paginadas e índices `(store_id, to_branch_id, status)` y `(store_id, from_branch_id, status)` |
| Las 2 tiendas en producción | Tablas nuevas y vacías; sin la función no se ve ni se puede crear nada; ordenar los productos de una venta no cambia el resultado (pruebas actuales sin cambios) |

### 14.12 Fase 5: plan y cobro — diseño (2026-12-24)

> Pedido: el cobro tiene que ser **claro, configurable, fácil de entender para el admin y
> para el cliente, y sin errores**, porque así se cobra a los clientes. Un segundo negocio
> lo da **solo la plataforma**, con los días de prueba que el admin elija (o ninguno). Un
> cambio a mitad del período se decide al hacerlo: desde el próximo período o cobrando la
> parte de los días que faltan.

#### 14.12.1 Cómo está hoy (revisado en el código)

| Tema | Hoy | Problema |
|---|---|---|
| Planes | Estándar Bs 70 (1 sucursal) y Multi-sucursal Bs 100 + Bs 25 por sucursal extra (privado). Precio especial por tienda (`custom_price`), exenta, promociones por mes | — |
| Período | Mensual, mismo día cada mes (`next_billing_date`, `add_months`). Un pago cubre 1 a 12 meses, lo registra el admin, idempotente por referencia, se puede anular | — |
| Prueba | `TRIAL_DAYS` = 30 para toda tienda nueva (registro) | No se elige por tienda |
| Gracia | 7 días (`GRACE_PERIOD_DAYS`), luego consulta; archivada a los 90 | — |
| Sucursales extra | La fórmula existe (`effective_price(…, extra_branches)`) | **Siempre se cobra con 0 extras** |
| Tope de sucursales | Solo con una fila manual (`limit_value`) | **Con el plan no hay tope**: sucursales sin límite y gratis |
| Cambio de plan | El admin lo cambia y vale desde ese momento; el período en curso no se toca | No hay forma de cobrar los días que faltan, ni de dejarlo para el próximo período |
| Monto a cobrar | Sugerido = meses × precio (con promoción mes por mes) | No hay un detalle de **qué** se cobra (líneas) guardado con el pago |
| Otro negocio | Registrarse con el mismo correo da "ya está registrado"; solo se entra a otro negocio por invitación | No hay solicitud ni alta por la plataforma |
| Funciones | Encender o apagar por tienda con fecha de fin (`store_features`); al perder Multi-sucursal, solo lectura (4d) | Una función no tiene precio propio |

#### 14.12.2 Cuántos planes: pocos planes, todo lo demás son líneas

**Recomendación: 2 planes por negocio, y no un plan para "2 negocios".**

- **Estándar**: 1 sucursal (la Principal). Bs 70.
- **Multi-sucursal**: la Principal incluida + Bs 25 por cada sucursal extra activa, hasta el
  tope del plan (por ejemplo 5). Bs 100.
- **Complementos** (5d): funciones que se suman con su precio a cualquier plan (por ahora
  ninguna; las de sucursales siguen incluidas en Multi-sucursal, D-B7).
- **Ajustes por tienda**: precio especial, exenta, promoción, descuento por segundo negocio.

**Cada negocio tiene su propio plan y su propio cobro** (D-B6). Un "plan de 2 negocios" no
conviene:
- las combinaciones se multiplican (negocios × sucursales × complementos) y cada precio
  nuevo sería otro plan;
- si un negocio no paga, se suspende solo ese, no el otro;
- los datos ya están separados por negocio.

Para que el dueño vea todo junto, la vista **"Mi cuenta"** junta los cobros de sus negocios
(5c). Pagar todo en una sola vez queda para después, cuando haya pasarela.

Ejemplos (precios de hoy):

| Cliente | Negocios | Cobro al mes |
|---|---|---|
| Juan | 1 negocio en Estándar | Bs 70 |
| Ana | 1 negocio en Multi-sucursal con Principal + 2 extras | Bs 100 + 2 × 25 = **Bs 150** |
| Luis | Negocio A en Estándar; negocio B en Multi-sucursal con 1 extra | A: Bs 70; B: Bs 100 + 25 = 125. **Total Bs 195** en dos cobros |
| Luis, con descuento | Lo mismo, con 10 % en el segundo negocio | A: Bs 70; B: Bs 125 − 12,50 = 112,50 |

#### 14.12.3 Una sola función de precio, en líneas

`price_lines(store, plan, extras, complementos, ajustes, día) -> [Línea]` es la **única**
cuenta de lo que paga un negocio. La usan la pantalla del dueño, la vista previa del admin,
el monto sugerido y los cargos guardados, así nunca hay dos números distintos.

Cada línea: concepto, cantidad, precio unitario, monto (Decimal, redondeo a 0,01 *half up*
por línea; el total es la suma de las líneas redondeadas, así se puede sumar a mano).

```
Plan Multi-sucursal                     1 × Bs 100,00 = Bs 100,00
Sucursales extra (Centro, Norte)        2 × Bs  25,00 = Bs  50,00
Descuento segundo negocio (10 %)                      − Bs  15,00
Total del mes (15/01 al 15/02)                          Bs 135,00
```

Reglas:
- **Qué sucursales cuentan:** las extra **activas** el día en que se arma el cobro del período.
  Desactivar una a mitad de mes no devuelve nada; deja de contar desde el próximo período.
- **Tope:** el plan guarda `branches_included` (1) y `branches_max` (por ejemplo 5); una fila
  manual puede cambiar el tope de una tienda. La API lo exige con la fila del negocio
  bloqueada (como hoy). Bajar el tope no desactiva nada: solo impide crear más.
- **Precio especial:** hoy reemplaza todo. Propuesta (D-B13): reemplaza solo el plan base y
  las extras y complementos se suman, salvo que el admin marque **"precio cerrado"** (todo
  incluido).
- **Promoción:** como hoy, mes por mes; la línea dice cuál.

#### 14.12.4 La cuenta de cobro (5b): cargos guardados, pagos que los cubren

Hoy el pago dice "N meses, Bs X" sin el detalle. Para que no haya errores ni dudas:

- **Cargo**: lo que se debe por un período o por un cambio, con sus **líneas guardadas tal
  cual** (si mañana cambia el precio del plan, un cargo viejo se sigue entendiendo).
  Estados: pendiente, pagado, anulado.
- **Pago**: el de hoy (referencia, idempotente, anulable). Al registrarlo se aplica a los
  cargos pendientes, del más viejo al más nuevo. Si paga N meses, se arman los cargos de
  esos meses con sus líneas.
- **Saldo**: cargos − pagos. "Saldo a favor" si pagó de más (se usa en el próximo cargo;
  nunca se pierde).
- Los pagos que ya existen quedan como están (historia); los cargos empiezan con 5b.
- Tablas nuevas: `billing_charges` y `billing_charge_lines`, más `billing_payment_allocations`
  (qué parte de cada pago cubrió cada cargo). Ninguna tabla existente cambia de forma.

#### 14.12.5 Cambios a mitad de período

Al cambiar el plan, sumar una sucursal extra o un complemento, el admin elige y la vista
previa muestra el número exacto **antes de confirmar**:

| Opción | Qué pasa | Cuándo usarla |
|---|---|---|
| **Desde el próximo período** (por defecto) | La función se activa hoy; el precio nuevo empieza en la próxima fecha de cobro. Los días que faltan van de regalo | Lo más simple de explicar; buena atención al cliente |
| **Proporcional por días** | Se crea un cargo hoy por la diferencia de los días que faltan, y el precio nuevo vale desde el próximo período | Cuando el cambio es grande o a principio del período |
| **Prueba de la función** | Se activa con fecha de fin (por ejemplo 15 días) sin cobro; al terminar, si no se confirmó, vuelve atrás (en Multi-sucursal, sucursales extra en solo lectura, 4d) | Para que el cliente la pruebe |

**Cuenta proporcional** (regla de tres, por días):

```
diferencia mensual × días que faltan ÷ días del período
```

- **Días del período:** los reales, del día de cobro al siguiente (28, 29, 30 o 31; con
  `add_months`, el 31/01 pasa al 28/02).
- **Días que faltan:** desde el día del cambio, **incluido**, hasta la próxima fecha de
  cobro, **sin incluir**, contados en días de Bolivia (la hora no cambia el resultado).
- **Redondeo:** a 0,01, *half up*, una vez por línea y al final de su cuenta (nunca a mitad). Si hay dos cambios, cada uno es su línea y el total es la suma de las líneas redondeadas.
- **Plazo para pagarlo:** el admin lo elige (por defecto junto con el próximo cobro). Si
  vence sin pago, cuenta como deuda con la misma gracia de siempre.

Ejemplos (período del 15/12 al 15/01 = 31 días; cambio el 25/12 → faltan 21 días):

| Cambio | Cuenta | Cargo hoy | Desde el 15/01 |
|---|---|---|---|
| Estándar → Multi-sucursal | (100 − 70) × 21 ÷ 31 = 20,3225… | **Bs 20,32** | Bs 100 |
| Sumar 1 sucursal extra | 25 × 21 ÷ 31 = 16,9354… | **Bs 16,94** | +Bs 25 |
| Las dos el mismo día | 20,32 + 16,94 (cada línea redondeada) | **Bs 37,26** | Bs 125 |
| El mismo cambio el 14/01 (falta 1 día) | 30 × 1 ÷ 31 = 0,9677… | Bs 0,97 | Bs 100 |

**Bajar de plan o quitar algo a mitad de período:** vale desde el próximo período (ya
pagó el actual) y no se devuelve dinero. Si el admin lo quita hoy, puede dejar un **saldo
a favor** proporcional con la misma cuenta (opcional, D-B14).

En el período de prueba no hay nada que prorratear: el precio nuevo empieza con el primer cobro.

#### 14.12.6 Otro negocio para la misma cuenta (5c): solo la plataforma lo da

**El dueño no puede crearlo solo.** No hay ruta para eso, y el registro sigue rechazando un
correo que ya existe.

1. **El dueño lo solicita.** En el menú del negocio → "Solicitar otro negocio". Indica el
   nombre, el rubro, la ciudad y una nota. Queda una **solicitud abierta** (como "Ya pagué"),
   con su estado a la vista: pendiente, aprobada o rechazada (con el motivo).
2. **La plataforma la ve.** En Plataforma → Solicitudes, con un aviso en Inicio. Llega un
   correo al equipo.
3. **El admin lo crea.** Desde la solicitud o directo (si el cliente llamó) → "Crear negocio
   para esta cuenta":
   - la cuenta del dueño (de la solicitud, o buscada por correo);
   - el nombre del negocio y su plan;
   - **el inicio del cobro**:
     - **días de prueba**: 0, 10, 15, 20 o 30, o un número de 0 a 90. La pantalla dice si
       esa cuenta ya tuvo una prueba en otro negocio (sugerido: 0 para el segundo);
     - **sin prueba** (cobra desde el primer día): el primer mes vence el día del alta. El
       admin puede registrar el pago en el mismo paso. Si no, el negocio tiene **N días para
       pagar** (por defecto 7, la gracia de siempre) y después pasa a consulta;
   - el precio especial o el descuento de segundo negocio, si corresponde.
4. **Al confirmar:**
   - se crea el negocio con su Principal y la membresía de dueño;
   - la solicitud queda aprobada;
   - el dueño recibe un correo y ve el negocio nuevo en "Cambiar de negocio";
   - todo queda en el registro de la plataforma.

Seguridad y fallas:
- Solo con el permiso nuevo `stores.create` (rol admin de la plataforma; no soporte ni cobro).
- Crear lleva una clave: un doble toque no crea dos negocios.
- La solicitud y el alta van en una transacción.
- Un dueño puede tener hasta N solicitudes abiertas (por ejemplo 2). Más de eso se rechaza
  y no se llena la bandeja.

El mismo flujo de solicitud sirve para **"Quiero más sucursales"** y **"Quiero esta función"**:
el admin la aprueba con las opciones de §14.12.5.

#### 14.12.7 Lo que ve cada uno

- **Dueño → Configuración → Plan:**
  - las líneas de este mes (como en §14.12.3);
  - la próxima fecha y el monto;
  - los cargos pendientes con su cuenta a la vista ("16 de 31 días × Bs 25");
  - el historial de cargos y pagos;
  - sus solicitudes.
- **Dueño → Mi cuenta** (con 2 o más negocios): cada negocio con su plan, su próximo cobro y
  su saldo, y el total.
- **Admin → Tienda:** el mismo desglose. "Cambiar plan", "Sumar sucursal" y "Activar
  función" muestran la vista previa con las tres opciones y el número exacto antes de
  confirmar. El pago sugerido sale de los cargos pendientes.
- **Correos:** al aprobar o rechazar una solicitud, al crear un cargo proporcional (con su
  cuenta) y en el aviso de cobro de siempre (con las líneas).

#### 14.12.8 Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Un error de cuenta cobra de más o de menos | Una sola función de precio con líneas. Pruebas de tabla: febrero, día 31, año bisiesto, cambio el primer y el último día, promoción, precio especial, exenta, 0 a 5 extras. El monto se muestra y se confirma antes de crear el cargo |
| Cambiar el precio de un plan cambia cobros ya hechos | Los cargos guardan sus líneas tal cual; un precio nuevo vale solo para los cargos que se arman después (como `effective_from` hoy) |
| Cobrar dos veces el mismo período | Un cargo de período por negocio y fecha (única); pagos idempotentes por referencia (ya existe); asignación de pagos en una transacción con la fila del negocio bloqueada |
| Las tiendas de hoy cambian de monto sin aviso | 5a no cambia el monto de ninguna tienda sin extras. Antes de desplegar, una consulta de solo lectura lista las tiendas con extras y su monto nuevo; si hay alguna, el admin decide (precio especial o aviso) |
| Sucursales gratis sin tope hoy | 5a pone el tope en el plan; las sucursales que ya existen quedan, solo se impide crear más |
| Segundo negocio con otra prueba gratis | La prueba la elige el admin en cada alta; la pantalla muestra las pruebas anteriores de la cuenta |
| Alguien crea negocios sin permiso | No hay ruta del dueño; `stores.create` solo para el rol admin; registro de la plataforma; clave contra doble alta |
| Muchas consultas por petición | Lo que tiene el negocio (plan, funciones, tope) se lee una vez por petición y se reutiliza; prueba de cantidad de consultas |
| Lo esperado y lo cobrado se desfasan | Revisión diaria de solo lectura (como la conciliación de stock): cobro esperado contra sucursales y funciones activas por negocio |

#### 14.12.10 5a hecho (2026-12-24)

- **Migración 063:** `plans.branches_included` (1) y `plans.branches_max` (tope; los planes
  con Multi-sucursal quedan con 5, los demás sin tope). No cambia ningún precio (prueba
  en Postgres).
- **Precio en líneas** (`plan_lines`, `PriceLine` en `domain/entities/plan.py`):
  - plan o promoción, más las sucursales extra activas (las que pasan de las incluidas)
    × `extra_branch_price`;
  - redondeo half up por línea;
  - el precio especial sigue reemplazando todo (D-B13 llega con 5b).
  - `quote_price` y `suggest_amount` reciben las sucursales activas.
  - La lista y la ficha de la plataforma, el pago sugerido, las solicitudes de pago y
    `GET /billing/status` usan la misma cuenta.
- **Tope del plan:** con Multi-sucursal por el plan, crear sucursales respeta
  `branches_max`; una fila manual (`limit_value`) lo reemplaza. Antes, por el plan no había
  tope.
- **Pantallas:**
  - dueño → Configuración → Plan → "Lo que pagas al mes" (líneas y total);
  - admin → ficha de la tienda → "Sucursales activas" y el detalle;
  - admin → Planes → editar "Sucursales incluidas" y "Tope de sucursales".
- **Precios:** viven en la base y se cambian en Plataforma → Planes y precios (nueva fila
  "vigente desde"; lo cobrado no cambia). Bajar Estándar de 70 a 40 se hace ahí. Sin
  marcar "mantener el precio", las tiendas del plan pagan el nuevo desde su próximo pago.
- **Pruebas:**
  - `tests/unit/test_price_lines.py` (tabla: 1 a 6 sucursales, incluidas, centavos,
    promoción, precio especial, exenta);
  - `test_billing_5a.py` (dueño y plataforma ven lo mismo, pago sugerido, tope del plan y
    fila manual, editar y quitar el tope);
  - `test_migration_063_plan_branch_limits.py`.
  - Quitar las extras hace fallar 8; quitar el tope del plan, 1.

#### 14.12.11 5b hecho (2026-12-24)

- **Migración 064:** `billing_charges` y `billing_charge_lines`, y `billing_payments.in_ledger`.
  - Los pagos de antes quedan fuera del saldo, así nadie aparece debiendo lo que ya pagó.
  - Un solo cargo de mes vigente por tienda y fecha de inicio (índice único parcial).
  - Montos > 0; se puede repetir y bajar (prueba en Postgres).
- **Cada pago arma sus meses:** un cargo por mes con las líneas de ese momento (plan o
  promoción, sucursales extra). El pago entra en la cuenta. Anular el pago anula sus meses.
- **Saldo = pagado − cargado.** Los pagos cubren los cargos del más viejo al más nuevo
  (pagado, en parte, por pagar). Se calcula al leer: no hizo falta la tabla de asignaciones
  que pensamos en §14.12.4, porque el saldo es una suma y no puede descuadrarse.
- **Pago sugerido** = los meses + lo que debe − lo que tiene a favor. El diálogo de pago lo
  explica antes de confirmar.
- **Cambio de plan con tres opciones**, con la vista previa del número exacto
  (`GET /platform/stores/{id}/plan-preview`):
  - desde el próximo período (por defecto);
  - proporcional por días: un cargo con la cuenta a la vista ("Bs 30.00 × 21 ÷ 31 días");
    solo si hay un período pagado en curso, el plan nuevo cuesta más y no hay precio especial;
  - prueba: el plan no cambia; lo que suma se activa a mano con fecha de fin (1 a 90 días).
- **Cargos a mano** (fijo o mensual proporcional) con clave contra doble toque, y anular un
  ajuste. Los meses se anulan anulando su pago.
  - Sirve para "abrió una sucursal a mitad de mes" sin cambiar de plan.
  - Todo queda en el registro (`charge.created`, `charge.voided`).
- **Pantallas:**
  - admin → ficha → Plan: tarjeta "Cuenta" (saldo, cargos con sus líneas y estado, "Agregar
    cargo", "Anular");
  - admin → "Cambiar plan o precio": las tres opciones con su monto;
  - dueño → Plan → "Tu cuenta" (saldo y cargos por pagar con su cuenta).
- **No se hizo en 5b (queda anotado):**
  - correos al crear un cargo: el dueño lo ve en Plan y en el aviso de cobro de siempre;
  - saldo a favor al bajar de plan (D-B14): se puede dar con un cargo negativo más adelante.
    Hoy bajar de plan vale desde el próximo período, sin devolución.
- **Pruebas:**
  - `tests/unit/test_billing_charges.py`: los ejemplos del plan (20,32, 16,94, 0,97, 37,26),
    febrero, bisiesto, día de Bolivia y FIFO;
  - `test_billing_5b.py` (12);
  - `test_migration_064_billing_charges.py`.

#### 14.12.12 5c hecho (2026-12-24)

- **Migración 065:** `store_requests` (otro negocio, más sucursales o una función). La misma
  tabla guarda las altas directas del admin con su clave única: un doble toque no crea dos
  negocios, y queda el historial de altas.
- **El dueño pide** (Configuración → Plan → Solicitudes). Hasta 2 abiertas a la vez. Ve el
  estado y la respuesta, nunca el correo de quien respondió. No hay ruta para que cree un
  negocio solo.
- **La plataforma responde** (Plataforma → Solicitudes, con aviso en Resumen y en el menú):
  - **Crear negocio**, desde la solicitud o directo por correo. Permiso nuevo
    `platform.stores.create`, solo el rol admin. Se crea con:
    - su Principal y la membresía de dueño (aparece en "Cambiar de negocio");
    - su plan y precio especial opcional;
    - días de prueba: 0, 10, 15, 20, 30 u otro de 0 a 90. La pantalla muestra los
      negocios de la cuenta y si ya tuvieron prueba (sugiere 0);
    - o **sin prueba**: el primer mes vence el día del alta, con N días para pagar (1 a 30,
      por defecto 7). Queda "por pagar" con acceso completo hasta ese día y después pasa a
      consulta. Al pagar, el mes corre desde el día del alta.
  - **Más sucursales o una función:** se hace el cambio en la ficha y se marca aprobada, o
    se rechaza con motivo (lo ve el dueño).
- **Mi cuenta:** con 2 o más negocios, el dueño ve en Plan "Tus negocios": plan, estado,
  próximo cobro y saldo de cada uno, y el total al mes. Cada negocio se cobra por separado
  (D-B6).
- **Registro:** `store.created`, `store_request.decided`.
- **No se hizo en 5c:** correos al aprobar o rechazar (el dueño lo ve en Plan); el
  descuento por segundo negocio como porcentaje (por ahora, precio especial).
- **Pruebas:**
  - `test_billing_5c.py` (8): límite de abiertas; pedir no crea nada; alta con prueba,
    Principal, membresía y clave; sin prueba con días para pagar; solo admin; rechazar y
    responder; pruebas de la cuenta;
  - `test_migration_065_store_requests.py`.

#### 14.12.13 5d hecho (2026-12-24)

- **Migración 066:**
  - tabla `feature_prices`, vacía (precio al mes de una función como complemento);
  - columna `store_features.charged`, falsa por defecto.
  - Ninguna tienda cambia de monto al aplicarla.
- **Plataforma → Funcionalidades:** columna "Complemento" con "Poner precio", "Cambiar precio"
  y "Quitar precio". Pide permiso de planes y queda en el registro como
  `addon.price_changed`. El precio nuevo vale desde el próximo cobro: lo ya cobrado no cambia,
  porque los cargos guardan sus líneas (5b).
- **Ficha → Funciones → Cambiar:** con la función "Prendida a mano", si tiene precio y el plan
  no la trae, aparece **"Cobrar como complemento · Bs X/mes"**.
  - Sin marcar es regalo o prueba: gratis, como antes.
  - Marcada, suma una línea "Complemento …" al mes, que ven el admin, el dueño, el monto
    sugerido y el cargo del mes pagado.
  - Al marcarla se elige **desde el próximo cobro** o **cobrar hoy los días que faltan**. Esto
    último crea un cargo proporcional de 5b, una sola vez: si ya se cobraba, no se repite.
  - En prueba (sin período pagado) se rechaza antes de guardar.
- **Qué se cobra y qué no:**
  - Se cobra solo una fila manual encendida, vigente y marcada, de una función con precio.
  - Una fila vencida no se cobra. Quitar el precio deja de cobrarla en todas las tiendas.
  - No se cobra lo que el plan ya trae (se rechaza al marcar y se salta al sumar).
  - Tampoco se cobra en una tienda con precio especial o exenta: el precio especial sigue
    reemplazando todo (D-B13 queda para cuando haya "precio cerrado").
- **D-B7 (v3):** las funciones de sucursales siguen incluidas en Multi-sucursal. Cualquier
  función del catálogo puede además venderse aparte a una tienda Estándar. Las nuevas
  (facturación, cobro por QR, asistente) entran al catálogo y se venden igual, sin crear
  planes nuevos.
- **No se hizo en 5d:**
  - "precio cerrado" (D-B13);
  - complementos con cantidad (por ejemplo, N cajas);
  - aviso por correo al dueño cuando se le suma un complemento (lo ve en Plan).
- **Pruebas:**
  - `test_billing_5d.py`: solo marcado se cobra; el dueño lo ve y el mes pagado guarda la
    línea; prueba, vencida o sin precio no se cobra; el plan no cobra doble; precio especial;
    quitar el precio; prorrateo una sola vez; en prueba no cambia nada; función inexistente;
  - `test_addon_lines.py`;
  - `test_migration_066_addon_prices.py`.

#### 14.12.14 5e hecho (2026-12-24): correos al dueño y nombres desde el catálogo

Cierra dos de los pendientes de 5c y 5d. Los demás (precio cerrado, complementos con cantidad,
descuento en %) esperan a que un cliente los pida.

- **Correos al dueño:**
  - **Negocio creado:** desde una solicitud o directo. Dice cómo entrar (elegirlo arriba a la
    izquierda) y su prueba hasta tal día, o hasta cuándo pagar el primer mes.
  - **Solicitud respondida:** aprobada o rechazada (más sucursales, una función u otro
    negocio rechazado), con la respuesta de la plataforma, que el dueño ya ve en Plan.
  - **Complemento cobrado sumado:** con el precio al mes y, si se prorrateó, lo cargado hoy.
    Va a quien paga: el correo de facturación o los dueños activos, como los avisos de cobro.
    Un regalo o una prueba (sin marcar) no avisa nada. Volver a guardar algo que ya se cobraba
    no repite el correo.
  - **No van:** el correo de quien respondió, la nota interna de un alta directa ni datos de
    otras tiendas.
  - **Cuándo salen:** después de guardar, como tarea de fondo de la respuesta. Si el SMTP falla,
    el negocio, la respuesta o el complemento ya quedaron hechos y en el registro, y se anota en
    el log. Con `EMAIL_ENABLED=false` solo se anotan en el log.
- **Nombres de funciones:** la web ya no repite la lista.
  - Las solicitudes traen `feature_name`.
  - El dueño elige entre `GET /billing/feature-options`.
  - Tiendas, Registro, Historial y Planes usan el catálogo de `/platform/features`.
  - Una función nueva solo se agrega en `features.CATALOG`. Si el catálogo no carga, se ve la
    clave, nunca un hueco.
- **Pruebas:**
  - `test_billing_5e.py`: alta con y sin prueba, un solo correo y sin nota interna; rechazo con
    respuesta y nada si la decisión se rechaza; aprobación de función; complemento una sola vez
    y nada por un regalo; nombres en las solicitudes; un correo que falla no deshace nada;
  - `test_account_mail.py`: textos por tipo, montos, plantilla escapada y enlace solo al sitio.

#### 14.12.15 5f hecho (2026-12-24): avisos que faltaban y revisión diaria del cobro

Revisión de la Fase 5 contra este diseño: quedaban dos avisos de §14.12.6 y §14.12.7 y la
revisión diaria de §14.12.8. Sin migración.

- **Correo al equipo por una solicitud nueva** (§14.12.6, paso 2):
  - Va a quien puede responder: el equipo activo con `platform.billing.manage` (Admin y
    Facturación). Soporte no lo recibe.
  - Dice qué pidió, la tienda, quién lo pidió y la nota del dueño, con un botón a Solicitudes.
  - Sigue el aviso en la plataforma. El tope de 2 solicitudes abiertas evita una lluvia.
- **Correo al dueño por un cargo nuevo** (§14.12.7):
  - Cambio de plan proporcional: monto, concepto y la cuenta (`Bs X × días ÷ días del período`).
  - Cargo a mano: monto, concepto y líneas si hay más de una.
  - Va a quien paga, como en 5e. No lleva la nota interna (`reason`).
  - Un doble toque (la misma clave) no crea otro cargo ni otro correo. Un cambio desde el
    próximo período no avisa nada (no hay cargo).
- **Revisión diaria del cobro** (§14.12.8): `billing_reconciliation.py`, a las 8:30 después de
  las otras dos conciliaciones, y a mano con `python -m scripts.reconcile_billing` (sale con 1 si
  algo no cuadra). Solo lee y solo avisa. El informe trae ids, nunca nombres ni correos.
  - **Problemas** (suman a `problems`):
    - `branches_over_cap`: más sucursales activas que el tope de hoy (plan o fila manual);
    - `extra_branches_not_charged`: un plan con sucursales sin precio de extra (plan mal armado);
    - `charged_addon_without_price`, `charged_addon_in_plan`, `charged_addon_on_special_price`:
      complementos marcados que el cobro salta;
    - `store_without_current_plan`, `paying_store_without_billing_date`;
    - `charge_lines_mismatch`: cargo vigente cuyo monto no es la suma de sus líneas;
    - `ledger_payment_without_months`: pago de la cuenta sin ningún mes cargado.
  - **Solo informa** (en `info`, no suma): `free_extra_branches_by_manual_grant`. Son
    sucursales extra dadas con una fila manual sin cobrar, un regalo o una prueba que decidió
    el admin. En local la tienda QA aparece aquí. Así la revisión no falla todos los días por
    algo decidido.
  - Usa las mismas reglas del dominio que el cobro (`resolve_feature`, plan vigente), sin una
    segunda copia de la cuenta.
- **Pruebas:**
  - `test_billing_5f.py`: el equipo recibe la solicitud y Soporte no; plan proporcional con su
    cuenta y sin nota interna; cargo a mano una sola vez; nada desde el próximo período;
  - `test_billing_reconciliation.py`: tienda normal en 0 y cada problema detectado, en SQLite
    y Postgres;
  - `test_account_mail.py`: líneas, cuenta, destinatarios del equipo.
- **Sigue sin hacer, a propósito, hasta que un cliente lo pida:**
  - saldo a favor al bajar de plan (D-B14);
  - plazo propio para pagar un cargo proporcional (hoy entra en el próximo pago sugerido);
  - registrar el pago en el mismo paso del alta sin prueba;
  - precio cerrado y descuento en % (D-B13), complementos con cantidad;
  - prueba de cantidad de consultas.

#### 14.12.9 Fases de la 5 (cada una en su PR, en orden)

- **5a. Cobro correcto de sucursales.** Sin tablas nuevas de cobro.
  - `branches_included` y `branches_max` en el plan (migración aditiva).
  - `price_lines` en lugar de `effective_price`; las extras activas se cuentan.
  - El desglose en Configuración → Plan y en la tienda del admin.
  - Un cambio vale desde el próximo período (la única opción hasta 5b).
  - Prueba: las tiendas sin extras pagan exactamente lo mismo.
- **5b. Cuenta de cobro y cambios a mitad de período.** Cargos con líneas, asignación de
  pagos, saldo a favor, las tres opciones de §14.12.5 con vista previa, correos.
- **5c. Otro negocio por la plataforma.** Solicitudes (negocio, más sucursales, función);
  "Crear negocio para esta cuenta" con días de prueba o sin prueba y plazo del primer pago;
  "Mi cuenta"; permiso `stores.create`.
- **5d. Complementos con precio.** Precio por función en el catálogo; activar o quitar con
  las opciones de §14.12.5; revisar D-B7.

### 14.13 Fase 6: contraer — diseño y precauciones (2026-12-24)

Revisado en el código (main en `a489fb3`). La tabla de §10 la resumía como "borrar columnas,
1 día". **No alcanza:** hoy las dos copias las hace un trigger de la base que va **de lo viejo
a lo nuevo**. Las escrituras siguen yendo a lo viejo y la base las copia:

- `trg_products_mirror_stock`: `products.stock`/`min_stock` → fila de la Principal en
  `product_stock`. La venta, la anulación, el ajuste, la sincronización, el CSV y los
  controles de "stock insuficiente" de la Principal escriben y revisan `products.stock`.
  Solo las otras sucursales (Fase 3) escriben `product_stock` directo.
- `trg_users_mirror_membership`: `users.store_id`/`role`/`is_active` → `memberships`. El
  registro, las invitaciones y los cambios de rol escriben `users`.

Borrar las columnas tal cual rompería todas esas escrituras. Por eso la Fase 6 va en 3 PRs,
cada uno desplegado y observado antes del siguiente.

#### 14.13.1 Lo que falta (inventario)

| Qué | Dónde (hoy) | Qué cambia |
|---|---|---|
| Escrituras del stock de la Principal | `product_repository`, `sync_repository`, `product_batch_repository`, `branch_repository`, `dev_seed` | Todas a `product_stock`, con el mismo bloqueo de fila y el mismo "stock insuficiente" |
| Lecturas por interruptor | `stock_source.py` (un solo lugar) y sus usos en 5 repositorios | Siempre `product_stock`; `stock_source.py` queda con una sola rama |
| Escrituras de persona y negocio | registro, invitaciones, roles, bajas (`users.store_id`, `users.role`) | A `memberships` directo |
| Negocio por defecto al entrar | `store_context.py`: si nunca eligió, `users.store_id` | La membresía de dueño más antigua (o la única) |
| `store_id` en el token | `supabase_auth.py` lee `user_metadata.store_id` | No se usa para decidir el negocio; solo la membresía |
| `users.role` | 57 lecturas de `.role` para revisar una por una | `membership.role`; `users.role` deja de existir |
| `users.is_active` | Mezcla "cuenta" y "trabaja aquí" | **Se queda** como "cuenta activa"; "trabaja aquí" es `memberships.is_active` |
| Interruptores | `STOCK_READ_SOURCE`, `MEMBERSHIP_READ_SOURCE` (settings + 6 archivos cada uno), `MULTI_BRANCH_RELEASED` (`features.py`) | Se borran; el código queda como producción hoy (`branch`, `membership`, `true`) |
| Compatibilidad con apps viejas | `sync.legacy_stock_set` (un `product.upsert` con `stock`); petición sin `X-Branch-Id` = Principal | **Se queda en la 6a** (no se cambia lo que ven los clientes en el mismo PR que cambia dónde se guarda): ahora fija la Principal en `product_stock`. Se retira en la 6d si el log sigue en 0. Sin cabecera sigue siendo la Principal |
| `products.min_stock` | También lo copia el trigger | Decidir: el mínimo vive en `product_stock` por sucursal; `products.min_stock` se borra o queda como el valor inicial de una sucursal nueva |
| Pruebas | Suite en 3 modos (SQLite, `branch`, Postgres); triggers creados por `create_all` | Un solo modo. Los tests de contrato (`tests/contract/`) **no cambian**: la API sigue igual, con `stock` en el JSON del producto |
| Fuera del código | ERD (`diagrams/`), `examples/requests`, comandos de solo lectura que usan `products.stock` o `users.store_id`, variables en Dokploy | Actualizar; las 3 variables se borran de Dokploy después de 6b |

#### 14.13.2 Orden: 4 PRs (revisado al empezar la 6a)

Al implementar se separó el stock de las personas: cada PR es más chico, se prueba por su
lado y vuelve atrás por su lado.

- **6a. Stock: escribir y leer solo `product_stock`** ✅ (ver §14.13.5).
- **6b. Personas: escribir y leer solo `memberships`** ✅ (ver §14.13.6). El negocio por
  defecto quedó como "el último usado; si no, la membresía **más antigua**" (no "la de dueño
  más antigua"): es exactamente el `users.store_id` de hoy, así nadie cambia de negocio al
  entrar.
- **6c. Borrar lo viejo (la migración 069)** ✅ (ver §14.13.7). Se planeó para después de
  1 semana de 6a y 6b en producción; como las 2 tiendas de producción son del dueño y no
  usan nada multi-sucursal, se decidió desplegar las tres seguidas con la vuelta atrás
  ensayada (§14.13.7).
  - Antes de borrar, la migración **se revisa sola** y aborta sin tocar nada si algo no
    cuadra.
  - **Copia de archivo** en la misma transacción: `legacy_products_stock (product_id,
    stock, min_stock)` y `legacy_users_store (user_id, store_id, role)`.
  - Borra los 4 triggers, sus funciones y las columnas `products.stock`, `users.store_id`,
    `users.role` (y `products.min_stock` según se decida).
  - **Bajarla es posible:** el downgrade recrea las columnas desde `product_stock` y
    `memberships`.
- **6d. Limpieza (2 a 4 semanas después).** Borrar las tablas `legacy_*`, las conciliaciones
  que ya no comparan nada, las variables de Dokploy y, si `sync.legacy_stock_set` sigue en 0,
  la compatibilidad con apps anteriores a la 1d.

#### 14.13.3 Precauciones antes de cada paso

- **Antes de 6a:**
  - ≥ 2 semanas con `reconcile_stock` y `reconcile_memberships` en `"problems": 0`, corridas a
    mano: el log del contenedor se pierde en cada deploy.
  - **Ninguna app vieja:** 0 líneas `sync.legacy_stock_set` en ese tiempo. Si aparecen, ver
    qué equipo es (`device=`) y actualizarlo antes.
  - Ensayo completo con el último backup de producción restaurado en local: migrar, vender,
    anular, ajustar, CSV, transferir, sincronizar con ventas pendientes, invitar y cambiar de
    negocio.
- **Antes de 6b:**
  - Backup justo antes del deploy, guardado en tu máquina. Probar que se restaura, no solo
    que existe.
  - Deploy en un horario sin ventas, sin que nadie esté abriendo o cerrando caja.
  - Después: las mismas revisiones de §8.2 en producción y una prueba corta (vender, abrir
    y cerrar caja, sincronizar un celular con ventas pendientes, entrar con una persona de
    cada rol).
- **Siempre:** un deploy por paso, y la migración que borra (6c) nunca junto con el código
  que deja de usar las columnas (6a, 6b). Si el contenedor viejo atiende unos segundos,
  escribiría en columnas que ya no existen.

#### 14.13.4 Riesgos

| Riesgo | Mitigación |
|---|---|
| Una escritura de la Principal que se olvidó y sigue yendo a `products.stock` | En 6a el trigger va al revés; un test busca en el código escrituras a `products.stock`/`users.store_id`/`users.role` y falla si queda alguna |
| "Stock insuficiente" deja de bloquear en una venta concurrente | Mismo bloqueo de fila sobre `product_stock` (`FOR UPDATE`); test de dos ventas a la vez en Postgres |
| Bucle entre triggers en una vuelta atrás | Escribir solo si cambió; `pg_trigger_depth()`; test que corre los dos sentidos |
| Una persona entra a otro negocio al perder `users.store_id` | Regla clara (última usada, si no la membresía más antigua = el `users.store_id` de hoy); la 068 aborta si no es así y la conciliación lo revisa cada día (`home_store_differs`); tests con 1 y con 2 negocios |
| Una baja en un negocio saca a la persona de todos al volver atrás | El trigger de la 068 copia a `users` solo para quien está en un único negocio; test con 2 negocios |
| Un `store_id`/`role` viejo en el token asciende o reactiva a alguien | Guardar la cuenta solo crea la membresía si falta; nunca cambia el rol o el estado de una que existe (test) |
| Un celular viejo manda stock en el catálogo | 6a lo sigue aceptando (fija la Principal en `product_stock`, con log); se retira en la 6d solo si el log da 0 |
| Datos perdidos al borrar | Revisión dentro de la migración, copia `legacy_*`, downgrade que reconstruye con los datos de ese momento (probado con ventas hechas después de borrar) y backup del día |
| Volver atrás después de la 069 con el código anterior | Primero `alembic downgrade 068` con la imagen nueva, después revertir el merge; ensayado con el backup de producción y con la imagen de `main` arrancando contra la base bajada |
| La 069 bloquea las tablas mientras corre | `lock_timeout 15s`: si no consigue el bloqueo, aborta sin tocar nada y el contenedor se reinicia y reintenta; con los datos de producción tarda ~1 s. Si aborta por datos, la API nueva no arranca: se revierte el merge (la base sigue en 068) |

#### 14.13.5 6a hecho (2026-12-24): el stock se escribe y se lee solo en `product_stock`

**Sin cambios para el usuario ni en la API.** El contrato (`tests/contract/`) pasa igual.

- **Escrituras:** la Principal usa el mismo camino que las demás sucursales
  (`branch_stock.py`): cambios +/− con la condición de stock en el mismo `UPDATE`, bloqueo de
  la fila en `product_stock`.
  - Venta, anulación, ajuste, transferencias, CSV de sucursal, lotes, pedidos y
    sincronización pasan por ahí.
  - Como antes, un cambio de stock en la Principal sube `products.version` y `updated_at`
    (el contrato y las apps anteriores lo esperan).
  - Un producto nuevo nace con su fila en versión 1 (`initial_row`), igual que antes.
  - Guardar un producto que existe no cambia su stock; su mínimo va a la fila de la
    sucursal.
  - La app anterior a la 1d que manda `stock` en el catálogo sigue funcionando: fija la
    Principal con la fila bloqueada y deja `sync.legacy_stock_set` en el log.
- **Orden de bloqueo:** primero `product_stock`, después `products`. Una prueba en Postgres
  frena una edición justo antes de escribir el mínimo y mete una venta del mismo producto.
  Con el orden al revés, la prueba falla (se probó a propósito) y con el de la 6a pasa.
- **Migración 067:** trigger `trg_product_stock_mirror_back` (fila de la Principal →
  `products.stock`/`min_stock`).
  - Escribe solo si cambió y no corre desde otro trigger (`pg_trigger_depth()`), así que
    convive con el de la 057 sin bucle.
  - Antes de quedar puesta revisa que los dos lados estén iguales; si no, aborta sin dejar
    nada.
  - Se puede repetir y bajar. No cambia tablas ni datos.
- **`STOCK_READ_SOURCE` borrada** del código, `docker-compose.yml` y `.env.example`. Si sigue
  en Dokploy no pasa nada (`extra="ignore"`, con prueba).
- **Vuelta atrás:** redesplegar el código anterior. Lee y escribe `products.stock`, que la 067
  mantiene al día; el trigger de la 057 sigue copiando a la Principal. No hace falta bajar la
  migración.
- **Una prueba impide volver a usar `products.stock`:** `test_no_legacy_stock_writes.py`
  busca en `src/` escrituras o lecturas de esa columna.
- **Pruebas nuevas:**
  - la copia en los dos sentidos sin bucle y que otra sucursal no se copia;
  - venta y ajuste en la Principal que dejan la versión como siempre;
  - la última unidad vendida dos veces a la vez se vende una sola (Postgres);
  - una venta en medio de una edición, sin bloqueo cruzado (Postgres);
  - la migración 067 contra Postgres real: sube, aborta si no cuadra, se repite y baja;
  - una variable vieja en el entorno no impide arrancar.
- **Antes del deploy:**
  - las 2 semanas de conciliación limpia (desde el 7 de enero);
  - 0 `sync.legacy_stock_set`;
  - backup fresco y el ensayo `scripts/rehearse-migration.sh` con ese backup.

#### 14.13.6 6b hecho (2026-12-24): las personas se escriben y se leen solo en `memberships`

**Sin cambios para el usuario ni en la API.** `users` queda como **la cuenta** (correo,
nombre, contraseña, plataforma); el negocio, el rol y el estado de cada persona viven en
`memberships`.

- **Escrituras (`UserRepository`):**
  - `save` / `save_with_password` escriben solo la cuenta y, si la persona trae negocio y no
    tiene membresía ahí, la crean (un Cajero o Encargado queda en la Principal).
  - **Nunca cambian el rol o el estado de una membresía que ya existe.** Antes el trigger de
    la 058 copiaba lo que viniera en `users` (p. ej. un `role` viejo del token); ahora eso
    solo lo hacen `update_role` / `update_status`, en ese negocio.
  - `update_role` / `update_status` escriben solo la membresía.
  - El registro, Google, las invitaciones, el seed local y "otro negocio para la cuenta"
    pasan por ahí.
- **Lecturas:** `User.store_id/role/is_active` de una cuenta salen de su **membresía más
  antigua** (el negocio de siempre); la sesión, el cambio de tienda y el contexto de cada
  petición salen de las membresías, como en producción desde la 1c.
- **Migración 068:** trigger `trg_memberships_mirror_back` (membresía → `users.store_id`,
  `role`, `is_active`).
  - **Solo para quien está en un único negocio** (la regla de siempre). Con varios, una
    baja en uno no toca `users.is_active`: el código anterior, si se vuelve atrás, la
    sacaría de todos.
  - Escribe solo si cambió y no corre desde otro trigger (`pg_trigger_depth()`): convive con
    el de la 058 sin bucle (test en los dos sentidos).
  - Antes de quedar puesta revisa que no haya personas sin membresía, con rol o estado
    distinto, ni con un negocio de siempre distinto de `users.store_id`. Si hay, aborta sin
    dejar nada y pide correr `reconcile_memberships`.
  - Se puede repetir y bajar. No cambia tablas ni datos.
- **Conciliación:** nueva revisión `home_store_differs` (el negocio de siempre calculado vs
  `users.store_id`). Tiene que dar 0 todos los días.
- **Interruptores borrados:**
  - `MEMBERSHIP_READ_SOURCE`: se quitaron los caminos "legacy" (login, renovar, Google,
    `/me/memberships`, cambiar de tienda, invitar a una cuenta existente).
  - `MULTI_BRANCH_RELEASED`: Multi-sucursal la deciden el plan y Plataforma → Funciones.
    El mecanismo de interruptor global queda (`FeatureDef.global_setting`, ahora opcional)
    para lanzar una función nueva más adelante.
  - Si siguen en Dokploy no pasa nada (`extra="ignore"`, con prueba). Se borran de Dokploy
    en la 6d junto con `STOCK_READ_SOURCE`.
- **Vuelta atrás:** redesplegar el código anterior (con `MEMBERSHIP_READ_SOURCE=membership`
  y `MULTI_BRANCH_RELEASED=true` todavía en Dokploy, que es como está). Lee `users`, que la
  068 mantiene al día; el trigger de la 058 sigue copiando a `memberships`. No hace falta
  bajar la migración. **Por eso no borrar esas variables de Dokploy antes de la 6d.**
- **Una prueba impide volver a usar `users.store_id`/`role`:**
  `test_no_legacy_user_store_writes.py`.
- **Pruebas nuevas** (`test_people_memberships_6b.py`, `test_migration_068_…`):
  - alta, cambio de rol y baja escriben la membresía y `users` la sigue;
  - con 2 negocios, un cambio en uno no toca `users`;
  - los dos triggers sin bucle;
  - guardar la cuenta no asciende ni reactiva;
  - el negocio de siempre es la membresía más antigua; una cuenta sin membresías no tiene
    negocio;
  - entrar va a la última tienda usada y, si no, a la de siempre;
  - las variables borradas no impiden arrancar;
  - la 068 contra Postgres real: sube, aborta si no cuadra, se repite y baja.
- **Antes del deploy:** 6a desplegada y observada; `reconcile_memberships` en 0 (ahora
  incluye `home_store_differs`); backup fresco y el ensayo con ese backup.

#### 14.13.7 6c hecho (2026-12-24): se borran las columnas viejas (migración 069)

**Sin cambios para el usuario ni en la API.**

- **Migración 069** (solo Postgres; en una transacción):
  1. `lock_timeout 15s` y bloqueo de `products`, `product_stock`, `users`, `memberships`
     (nadie escribe mientras se revisa y se borra).
  2. **Se revisa sola** con las mismas reglas de la conciliación (cada producto con su fila
     de la Principal igual a `products.stock`/`min_stock`; cada persona con su membresía,
     mismo rol, estado y negocio de siempre). Si algo no cuadra aborta con el detalle y
     **no borra nada**.
  3. Copia `legacy_products_stock` y `legacy_users_store` (con RLS y sin permisos para
     `anon`/`authenticated`), y revisa que tengan todas las filas.
  4. Borra los 4 triggers y sus funciones (057, 058, 067, 068), los índices de esas
     columnas y las columnas `products.stock`, `products.min_stock`, `users.store_id`,
     `users.role`. Sin `CASCADE`: si algo más dependiera de ellas, falla y no borra.
- **Se puede bajar** (`alembic downgrade 068`): recrea las columnas con **lo de ese
  momento** (stock y mínimo de la fila de la Principal; negocio y rol de la membresía más
  antigua, si no de la copia `legacy_*`), los índices y los 4 triggers, y corre las
  revisiones de la 067 y la 068: si la reconstrucción no cuadra, aborta. Después borra las
  `legacy_*`.
- **Código:** sin `stock`/`min_stock` en `ProductModel` ni `store_id`/`role` en
  `UserModel`. Un producto sin fila en una sucursal toma el mínimo de la Principal (si no,
  1). Las relaciones `MembershipModel.user/store` existen solo para el orden de inserción
  (Postgres revisa las claves al instante).
- **Conciliaciones:** ya no comparan dos lados.
  - `reconcile_stock`: `missing_primary_row`, `store_without_primary`, `row_of_other_store`,
    `batches_over_branch_stock`.
  - `reconcile_memberships`: `account_without_membership` (nueva), `non_owner_without_branch`,
    `store_without_active_owner`.
- **Ensayo** (`scripts/rehearse-migration.sh`): ahora con `REHEARSAL_ROLLBACK_TO=068` baja la
  copia migrada, la compara con la foto de antes y vuelve a subir. Con el backup de
  producción: 055 → 069 en ~1 s, todo cuadra, y la vuelta atrás también.
- **Probado:**
  - SQLite y Postgres completos; la 069 contra Postgres real: borra, deja la copia, aborta
    si no cuadra (y no borra), baja con ventas y cambios de rol hechos después de borrar,
    vuelve a subir.
  - App local en 069: crear, ajustar, vender, "sin stock", editar mínimo, app vieja;
    invitar, cambiar rol, baja en un negocio, cambiar de tienda. Conciliaciones en 0.
  - **Vuelta atrás real en local:** `alembic downgrade 068` y la imagen de `main` (el código
    de producción de antes de la 6a) arranca contra esa base y vende, ajusta y sincroniza
    bien; después se volvió a subir a 069.
- **Vuelta atrás en producción:** primero bajar la base con la imagen nueva, después revertir
  el merge (el código anterior no arranca bien sin las columnas). Ver la guía de deploy del
  PR. Las variables `STOCK_READ_SOURCE`, `MEMBERSHIP_READ_SOURCE` y `MULTI_BRANCH_RELEASED`
  siguen en Dokploy hasta la 6d por eso.
- **6d** (2 a 4 semanas después): borrar `legacy_*`, las variables de Dokploy y, si
  `sync.legacy_stock_set` da 0, la compatibilidad con apps anteriores a la 1d.

## 15. Cómo se prueba

- **Lo ya probado:** suite actual sin cambiar lo que verifica, tests de contrato y
  comparación visual (§9).
- **Aislamiento:** dos negocios y dos sucursales en ventas, stock, caja, reportes y
  sincronización.
- **Funciones:** sin fila, con fila, vencida, global apagado; la API rechaza lo no
  permitido aunque se llame directo.
- **Transferencias:** enviar, recibir con diferencias, cancelar, lotes, idempotencia,
  concurrencia (dos envíos y una venta a la vez sobre el mismo stock).
- **Sin conexión:** venta pendiente en A, cambiar a B, volver la conexión → llega a A;
  otra persona en el mismo celular; app vieja contra API nueva; migración de la base vieja.
- **Migración:** ensayo con el backup real, verificación automática, segunda corrida sin
  efecto.
- **E2E:** flujos M1–M8 a 375, 768 y 1280 px; dueño, encargado y cajero; con y sin la
  función.

## 16. Decisiones pendientes

> **Decididas el 2026-12-22:** se aceptaron todas las recomendaciones de esta tabla.

| Id | Decisión | Recomendación (aceptada) |
|---|---|---|
| D-B1 | Precio del plan Multi-sucursal | Base + monto por sucursal extra |
| D-B2 | Precio distinto por sucursal | No en esta versión; tabla de excepciones después |
| D-B3 | ¿El cajero puede recibir transferencias? | Sí, si el dueño lo permite: permiso extra del cajero `transfers.receive` en Configuración → Personas (el mismo mecanismo que `sales.void_own`, §5) |
| D-B4 | ¿Transferencias sin conexión? | No en esta versión |
| D-B5 | Catálogo público con varias sucursales | Un catálogo; el cliente elige dónde recoge |
| D-B6 | ¿Cobrar por negocio o por persona en varios negocios? | Por negocio (como hoy); la persona no paga |
| D-B8 (2026-12-24) | ¿Precio o promoción solo en una sucursal? | Sí, más adelante (Fase 7): un precio o descuento por sucursal que reemplaza al general solo ahí, con fecha de fin, si el dueño activa "Permitir precios por sucursal". Hasta entonces el precio es del negocio |
| D-B9 (2026-12-24) | ¿Qué pasa cuando se quita o vence Multi-sucursal? | Las sucursales extra pasan a solo lectura (§6.10), adelantado a la Fase 4d: hoy siguen vendiendo sin la función |
| D-B10 (2026-12-24, propuesta) | ¿Cuántos planes? | 2 planes por negocio (Estándar y Multi-sucursal) más complementos y ajustes; no un plan de "2 negocios" (§14.12.2) |
| D-B11 (propuesta) | Sucursales incluidas y tope de Multi-sucursal | Incluye la Principal; Bs 25 por extra; tope 5 (configurable por plan y por tienda) |
| D-B12 (propuesta) | ¿Quién crea un segundo negocio? ¿Con prueba? | Solo la plataforma, por solicitud o directo; prueba de 0 a 90 días elegida en cada alta (sugerido 0 para el segundo); sin prueba, N días para pagar el primer mes (por defecto 7) |
| D-B13 (propuesta) | ¿El precio especial reemplaza todo? | Solo el plan base; extras y complementos se suman, salvo "precio cerrado" |
| D-B14 (propuesta) | Cambios a mitad de período | El admin elige: desde el próximo período (por defecto), proporcional por días o prueba; bajar o quitar vale desde el próximo período, sin devolución (saldo a favor opcional) |
| D-B15 (propuesta) | ¿Descuento por segundo negocio? | Opcional por tienda, como ajuste (porcentaje o monto), visible como línea |
| D-B7 **(v3, 2026-12-24)** | ¿Las funciones `transfers`, `branch_manager_role` y `consolidated_reports` se venden aparte o van incluidas en `multi_branch`? | Incluidas en `multi_branch`; desde 5d cualquier función con precio de complemento puede venderse aparte a una tienda cuyo plan no la trae (§14.12.13) |
