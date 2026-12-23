# Planes v2: corregir fechas, catálogo de funcionalidades, planes nuevos y promociones — plan

> Estado: **terminado** (2026-12-22): PR 1 corregir vencimiento y catálogo, PR 2 planes nuevos, PR 3 promociones. Sigue al [plan de plataforma](../plataforma/PLAN.md)
> (terminado) y va **antes** del [plan de sucursales](../negocio-sucursales/PLAN.md), que usa los
> planes y las funciones. La pasarela de pagos queda para después (`docs/pasarela-pagos/`).

## 1. Qué se pidió

1. Cambiar a mano la fecha de vencimiento de una tienda (corregir un error, regalar días).
2. Conocer **todas** las funcionalidades de la app desde Plataforma: cuáles vienen en todos los
   planes y cuáles son opcionales. Cada funcionalidad nueva se agrega ahí; si es opcional, se puede
   incluir en un plan.
3. Crear planes nuevos (casi lo mismo con otro precio, o con más funciones).
4. Promociones: un precio rebajado por un tiempo, para todo un plan o para tiendas elegidas.
5. Cambiar el plan de ciertas tiendas (**ya existe**: ficha → Plan y funciones).

## 2. Cómo está hoy (revisado en el código)

| Tema | Hoy |
|---|---|
| Fechas | Cambian al **registrar un pago** (calcula sola la nueva fecha), **extender gracia**, **anular** o **marcar sin cobro**. `PATCH /platform/stores/{id}/billing` acepta una fecha, pero **no tiene pantalla** y solo cambia la fecha: una tienda en consulta quedaría "al día hasta marzo" y bloqueada igual. |
| Funcionalidades | `features.CATALOG` tiene solo las 4 opcionales de sucursales. Lo básico (vender, productos, caja…) no está en ningún lado. |
| Planes | Tabla `plans` con una fila por versión de precio (052/053). Solo se **editan** los 2 que creó la migración (Estándar, Multi-sucursal). No se pueden crear. |
| Precio de una tienda | Precio especial (sin fecha de fin) > precio del plan. Solo lo usa Plataforma (monto sugerido al registrar un pago, ingreso esperado). **El dueño no ve precios** en la app. |

## 3. Diseño

### 3.1 Corregir el vencimiento (PR 1)

Una acción **"Corregir vencimiento"** en la ficha (pestaña Pagos y Zona de cuidado), permiso
`platform.billing.manage`, con motivo obligatorio.

- **En prueba** (todavía no pagó): cambia el fin de la prueba.
- **Si no**: cambia la fecha de cobro y **deja la tienda al día**, igual que un pago pero sin
  monto: estado activo, sin gracia, acceso completo, se aplican las ventas en espera y, si estaba
  en consulta o en gracia, le llega el correo "Tu tienda está activa de nuevo".
- El día elegido vence a las 23:59 de Bolivia.

| Riesgo | Mitigación |
|---|---|
| Fecha y estado no coinciden (al día pero bloqueada) | Un solo caso de uso que cambia fecha **y** estado juntos, con la misma regla que el pago. El endpoint viejo sin pantalla queda solo para datos de facturación. |
| Un error de tipeo regala años (2099) | Solo desde hoy hasta **13 meses** adelante; la ventana muestra "de 22/12/2026 a 15/01/2027 (+24 días)" antes de confirmar. |
| Usarla en vez de registrar el pago (se pierde el ingreso) | El texto lo dice ("si pagó, usa Registrar pago"); queda en el Registro y **alerta por correo a los admins** (es tiempo regalado). |
| Tienda sin cobro, bloqueada o archivada | Sin cobro: no vence (409). Bloqueada: primero se desbloquea (409). Archivada: se permite, como el pago. |
| El dueño ve el motivo interno | Historial del dueño con texto fijo "Fecha de vencimiento ajustada"; el motivo solo en Plataforma. |
| Fecha en el pasado para "vencerla ya" | No se permite: para eso está el ciclo normal. Reduce errores. |

### 3.2 Catálogo de funcionalidades (PR 1)

Una página **Funcionalidades** en Plataforma con todo lo que hace la app, por área (Ventas,
Productos y stock, Caja, Reportes, Catálogo público, Equipo, Configuración, Celular,
Sucursales). Cada una dice qué hace, quién la usa (dueño, cajero) y si es **básica** (todos los
planes) u **opcional** (se incluye por plan o se prende a mano, con su interruptor global).

- Vive en código (`domain/entities/capabilities.py`), no en la base: describe lo que el código
  hace, se versiona con él y no se puede desincronizar editándolo a mano.
- Las opcionales son las de `features.CATALOG`; el catálogo las referencia por clave.

| Riesgo | Mitigación |
|---|---|
| Se agrega algo y nadie lo anota | Un **test** falla si una función opcional no está en el catálogo, y `AGENTS.md` pide agregar cada funcionalidad nueva al catálogo. |
| Prometer algo que no existe | Solo lo que existe hoy; lo que viene (sucursales) se marca "En preparación" mientras su interruptor global esté apagado. |

### 3.3 Planes nuevos (PR 2)

**Crear plan** en Planes y precios: nombre, precio al mes, precio por sucursal extra, descripción,
funciones opcionales incluidas y si está **a la venta** o es **solo para tiendas elegidas**.
"Copiar de" un plan existente para hacer "lo mismo con otro precio". El código interno sale del
nombre (`basico`, `pro_2027`) y no cambia nunca. **Retirar** un plan lo saca de la lista de
elegibles; solo se puede si ninguna tienda está en él.

| Riesgo | Mitigación |
|---|---|
| Código repetido o que rompe URLs | Se genera del nombre (minúsculas, sin acentos, `_`), se valida único (también contra planes retirados) y no se edita. |
| Borrar un plan con tiendas deja tiendas sin precio | No se borra: se **retira**, y solo con 0 tiendas. Su historia de precios queda. |
| Demasiados planes confunden | Tope de 20 planes activos; los retirados se ven aparte. |
| Plan "a la venta" sin uso real | Hoy toda tienda nueva empieza en Estándar; "a la venta" queda listo para la pasarela y la página de precios. Se aclara en la pantalla. |
| Cambiar funciones de un plan cambia lo que ven muchas tiendas | Ya existe: el cambio queda en el registro y, al guardar, la pantalla dice cuántas tiendas lo tienen. |

Migración: `plans.retired_at` (nullable). Sin datos que mover.

### 3.4 Promociones (PR 3)

**Promoción** = precio al mes rebajado, con **inicio y fin**, para **todo un plan** o para
**tiendas elegidas**. Termina sola en su fecha; también se puede terminar antes (con motivo).

Precio que paga una tienda (de mayor a menor prioridad):

1. Sin cobro → nada.
2. **Precio especial** de la tienda (un acuerdo puntual).
3. **Promoción vigente**, sea para esa tienda o para todo su plan.
4. Precio del plan.

Si hay dos promociones a la vez para la misma tienda (por ejemplo una del plan y otra solo para
ella), gana **la más barata**; a igual precio, la de tiendas elegidas. Así una tienda elegida
nunca paga más que el resto del plan. Un mes ya empezado se mira en el momento del pago. Al registrar un pago de
varios meses, el monto sugerido usa el precio de promoción **solo para los meses que empiezan
antes del fin de la promoción** (3 meses con 1 de promo = 1 × promo + 2 × normal).

| Riesgo | Mitigación |
|---|---|
| Promoción sin fin que nadie recuerda | Fin obligatorio, hasta 12 meses; vence sola (se calcula, no depende de un proceso nocturno). |
| Pisar un acuerdo especial | El precio especial gana siempre; al elegir tiendas se avisa cuáles tienen precio especial. |
| Precio 0 o mayor que el normal | Entre Bs 1 y el precio del plan. Para "gratis" está "Sin cobro". |
| Pagar 12 meses al precio de promo justo antes del fin | El monto sugerido calcula mes por mes; si se registra otro monto, sale el aviso de "monto distinto" con nota obligatoria (ya existe). |
| Promociones solapadas | Se permiten (por ejemplo, una del plan y otra para 3 tiendas) y gana la más barata; la ficha dice cuál aplica y hasta cuándo. |
| Cambios de dinero sin rastro | Crear y terminar promociones va al Registro y **alerta a los admins**. El dueño no ve precios. |

Tablas: `promotions` (nombre, plan, precio, inicio, fin, terminada, motivo, quién) y
`promotion_stores` (promoción, tienda) para las de tiendas elegidas.

## 4. API

```
POST   /platform/stores/{id}/due-date          corregir vencimiento {date, reason}
GET    /platform/capabilities                  catálogo de funcionalidades
POST   /platform/plans                         crear {name, monthly_price, …, copy_from?}
POST   /platform/plans/{code}/retire           retirar (solo con 0 tiendas)
GET    /platform/promotions?status=active|scheduled|ended
POST   /platform/promotions                    crear
POST   /platform/promotions/{id}/end           terminar antes
```

## 5. Fases

| PR | Qué |
|---|---|
| 1 | Corregir vencimiento + catálogo de funcionalidades (sin migración) |
| 2 | Planes nuevos y retirar (migración 054) |
| 3 | Promociones (migración 055) |

Cada PR con tests (SQLite y Postgres), probado en local.

## 6. Cómo se prueba

- Vencimiento: prueba vs. pagada; tienda en consulta vuelve al día y aplica ventas en espera;
  límites de fecha; sin cobro y bloqueada rechazadas; historial del dueño con texto fijo; alerta.
- Catálogo: toda función opcional está en el catálogo; el estado de cada opcional sigue al global.
- Planes: código generado y único; copiar de; retirar con tiendas → 409; el plan nuevo se puede
  asignar a una tienda y su precio se usa en el monto sugerido.
- Promociones: prioridad (especial > tienda > plan > normal), la más barata gana, vence sola,
  terminar antes, monto sugerido mes por mes, alerta y registro.
