# Panel de plataforma: administrar tiendas, planes, pagos y funciones — plan

> Estado: **terminado** (2026-12-22). A0–A4 hechos; el 2FA quedó pospuesto por decisión
> del dueño del producto (§9.1, D-P2). **A5** es opcional y **A6** (pasarela) tiene su propio
> plan. Mockups en [`mockups/`](mockups/) (se abren en el navegador, celular y PC).
>
> | Fase | Estado | Notas |
> |---|---|---|
> | A0 · Base segura | Hecha (#16) | `platform_role`, `platform_audit_log`, exenta, anular pago, historial del dueño con textos fijos |
> | A1 · Panel para cobrar | Hecha (#18) | Resumen, Tiendas, Ficha, Por cobrar, Registro |
> | A2 · Planes y precios | Hecha (#19) | `plans` (migración 052), precio especial, pagos del periodo y CSV |
> | A3 · Funciones | Hecha (#20) | `store_features` y `plans.features` (migración 053), `MULTI_BRANCH_RELEASED`. Ninguna pantalla de la tienda las usa todavía: llega con el plan de sucursales |
> | Ajustes | Hechos (#21, #22) | Registro con filtros, IP y equipo (solo admin); funciones vencidas visibles; totales de pagos exactos; solicitudes de 7 días marcadas (D-P6); Tiendas con filtro por función, "sin actividad 14 días" y CSV; pestaña Personas con enlace de acceso |
> | A4 · Seguridad reforzada | Hecha, sin 2FA | Equipo (sumar, cambiar rol, quitar; siempre un admin), alertas por correo a los admins, límites por persona en `/platform/*`, rutas viejas `/billing/admin/*` quitadas. **2FA pospuesto** (D-P2) |
> | A5 · Acceso de soporte | Opcional, no hecha | Solo si un día hace falta ver la tienda como el dueño (§9.4) |
> | A6 · Pasarela | Plan aparte | `docs/pasarela-pagos/` |
>
> **Lo que sigue fuera de este plan:** que las pantallas de la tienda usen las funciones y el
> precio por sucursal extra (hoy 0) llegan con el [plan de sucursales](../negocio-sucursales/PLAN.md).
> Antes de desplegar en producción: migraciones 047–053 ensayadas con backup,
> `MULTI_BRANCH_RELEASED=false`, revisar `READ_ONLY_MODE_ENABLED`, y fijar el precio real
> del plan Estándar desde Planes y precios (decisión de negocio, no de código).
>
> Se apoya en el plan de [suscripción](../suscripcion/PLAN.md) (ya en producción) y encaja
> con el de [negocios y sucursales](../negocio-sucursales/PLAN.md): usa su selector de
> contexto (M2) y su tabla `store_features`. Orden entre los tres: §14.

## 1. Objetivo

Hoy el administrador de la plataforma (nosotros) activa pagos con SQL o con un `fetch` en
la consola del navegador, no se entera de quién pidió pagar, no ve qué plan o precio
tiene cada tienda y no tiene dónde prender funciones. Queremos:

1. **Un espacio propio, "Plataforma"**, separado de la tienda, al que se entra con la
   misma cuenta y desde el mismo selector con el que se cambia de negocio o sucursal.
2. **Ver todas las tiendas** con su estado, plan, precio, vencimiento, pagos, funciones y
   salud (actividad), sin ver sus datos de negocio (productos, ventas, clientes).
3. **Hacer en segundos lo de todos los días**, sobre todo desde el celular: ver quién pidió
   pagar → verificar en el banco → **Registrar pago** → la tienda queda activa.
4. **Planes, precios y funciones** administrables (Estándar, Multi-sucursal, precios
   especiales, tiendas exentas, funciones con fecha de fin), listos para la pasarela.
5. **Seguro y auditable**, como en la industria: roles de plataforma, motivo obligatorio,
   registro de todo, segundo factor, y nunca mezclar lo interno con lo que ve el cliente.

## 2. Cómo está hoy (revisado en el código)

| Hoy | Problema |
|---|---|
| `users.is_platform_admin` (sí/no), `users.store_id`, `users.role` | Un solo nivel de admin; la persona solo puede estar en una tienda (eso lo resuelve el plan de sucursales con `memberships`) |
| Endpoints `/billing/admin/stores/{id}/billing`, `/grace`, `/payments` | Sin pantallas: se usan con SQL o la consola. No hay listado de tiendas ni historial de pagos para el admin |
| **Las rutas de admin validan primero la tienda propia del admin** (`get_current_user_context`) | Si la tienda del admin vence y el modo consulta está apagado, el admin **queda fuera del panel** (pasó en producción) |
| "Pagar ahora" del dueño solo deja `payment_requested` en `billing_audit_log` y abre WhatsApp | Nadie recibe un aviso; no hay una bandeja de pagos por revisar |
| El dueño ve en "Plan y pagos" el **motivo escrito por el admin y su correo** (`historyLine` muestra `reason` y `changed_by_email` de `billing_audit_log`) | **Lo interno se filtra al cliente** ("cliente moroso", correos del equipo) |
| No hay planes ni precios en la base: el precio se acuerda por WhatsApp; `billing_payments.amount` guarda lo cobrado | No se sabe cuánto debería pagar cada tienda ni el ingreso mensual |
| "De por vida" = `next_billing_date = 2099-12-31` por SQL | Parche: no se distingue una tienda exenta de una que pagó por adelantado |
| No hay forma de anular un pago registrado por error | Un pago en la tienda equivocada solo se arregla con SQL |

## 3. Cómo lo hace la industria (y qué tomamos)

| Práctica | Ejemplos | Aquí |
|---|---|---|
| **Consola interna separada** del producto del cliente, con identidad visual distinta | Shopify (Partners/Staff), Stripe (Dashboard vs. admin interno), Intercom | Espacio **Plataforma** con los colores de la app, la etiqueta amarilla PLATAFORMA y la franja "Volver a mi tienda" |
| **Roles de personal** distintos de los roles del cliente, mínimo privilegio | Stripe, Zendesk, GitHub (staff) | `platform_role`: admin, cobranza, soporte (§5) |
| **No ver datos del cliente por defecto**; acceso de soporte con permiso, temporal y registrado | Shopify "collaborator access", Intercom/Zendesk "impersonation" con consentimiento | Solo metadatos y conteos; el acceso de soporte queda para una fase opcional con permiso del dueño (§9.4) |
| **Registro inmutable** de cada acción de personal, con motivo | Todos (SOC 2) | `platform_audit_log` (§7) |
| **Segundo factor obligatorio** para el personal | Todos | TOTP de Supabase Auth para roles de plataforma (§9.1) |
| **Catálogo de planes con precio**; cambios de precio no afectan lo ya cobrado | Stripe Billing, Paddle, Chargebee | `plans` + precio guardado en cada pago; precio especial por tienda con motivo (§8) |
| **Funciones por cuenta** (entitlements) con origen: plan o manual | LaunchDarkly/Stripe Entitlements | `store_features` del plan de sucursales, administrada aquí |
| **Cola de trabajo** para lo que espera una persona | Stripe Radar reviews, colas de soporte | Bandeja **"Por cobrar"** (pidieron pagar) |

## 4. Espacios y cómo se cambia entre ellos

Una persona puede tener varios **espacios**: cada negocio en el que trabaja (y, con
Multi-sucursal, cada sucursal) y, si es personal de la plataforma, **Plataforma**.

- **El mismo selector** del plan de sucursales (M2): la hoja "Cambiar" lista
  *Mis negocios* y, al final, una sección **Plataforma → Panel de plataforma** solo para
  quien tiene `platform_role`. En PC, el bloque de la tienda arriba de la barra lateral
  abre el mismo selector. Mockup P1.
- **Plataforma tiene su propio armazón** con los **mismos colores de la app** (barra
  blanca, azul de la marca): menú lateral propio (en PC), barra de abajo
  propia (en celular: Resumen, Tiendas, Por cobrar, Más) y una franja fija
  **"Plataforma · Volver a mi tienda"**. Así nunca se confunde "estoy en mi tienda" con
  "estoy viendo la tienda de otro".
- **Ruta propia** `/plataforma/...` en la misma web (mismas cookies y sesión; sin
  subdominio). Recordamos el último espacio por persona y equipo para abrir ahí.
- **Nunca se actúa sobre otra tienda "desde adentro"** de esa tienda: el admin la ve como
  ficha en Plataforma. Entrar a operar como si fuera el dueño es el acceso de soporte
  (§9.4), con permiso y registro.
- **Plataforma no depende de la tienda propia**: las rutas `/platform/*` autentican a la
  persona y su `platform_role`, **sin evaluar el plan de su tienda**. Un admin con su
  tienda vencida, archivada o sin ninguna tienda entra igual al panel (§6.1).

## 5. Roles de plataforma y permisos

`users.platform_role` reemplaza a `is_platform_admin` (migración: `true → admin`). Con
`memberships` (plan de sucursales) los roles de negocio quedan en la membresía; el rol de
plataforma es de la **persona**.

| Permiso | Admin | Cobranza | Soporte |
|---|---|---|---|
| Ver resumen, tiendas, ficha, pagos, auditoría | ✓ | ✓ | ✓ |
| Registrar pago, anular pago (con motivo) | ✓ | ✓ | — |
| Extender gracia (con motivo) | ✓ | ✓ | ✓ (hasta 7 días) |
| Cambiar plan, precio especial, marcar exenta | ✓ | ✓ | — |
| Prender/apagar funciones | ✓ | — | — |
| Bloquear / desbloquear tienda | ✓ | — | — |
| Planes y precios del catálogo | ✓ | — | — |
| Equipo de plataforma (invitar, cambiar roles) | ✓ | — | — |
| Acceso de soporte (fase opcional) | ✓ | — | ✓ con permiso del dueño |

- **Hoy solo existe Admin** (tú). Los otros dos quedan definidos y el código pregunta por
  **permiso** (`platform.payments.record`), no por rol, para sumarlos sin reescribir.
- **Al menos un admin activo** siempre (no se puede quitar el último).
- Cambiar el rol de alguien es una acción auditada, con motivo y alerta por correo a los
  admins (**hecho en A4**, página Equipo). El segundo factor quedó pospuesto (§9.1).

## 6. Pantallas

En celular cada pantalla es una lista de tarjetas con acciones en hojas desde abajo; en
PC, tablas con filtros y paneles. Las dos leen la misma API.

### 6.1 Resumen — mockup P2

- **Lo que espera una acción** arriba: "3 pidieron pagar", "2 vencen en 7 días",
  "1 en consulta hace más de 60 días (se archiva pronto)". Cada uno lleva a la lista ya
  filtrada.
- **Números**: tiendas por estado (prueba, al día, en gracia, en consulta, archivadas),
  **ingreso mensual esperado** (suma del precio vigente de las tiendas al día, sin
  exentas ni pruebas), **cobrado este mes** (suma de `billing_payments`), pruebas que
  pasaron a pago en los últimos 30 días.
- **Actividad reciente** de la plataforma (últimas acciones del registro).

### 6.2 Tiendas — mockup P3

- Buscar por negocio, dueño, correo, teléfono o NIT.
- Filtros (chips): estado, plan, función prendida, exenta, "pidió pagar", "vence en 7
  días", "sin actividad 14 días".
- Columnas (PC): negocio, dueño, plan y precio, estado con fecha ("al día hasta 22/01",
  "consulta desde 16/12"), último pago, sucursales, última actividad. En celular: tarjeta
  con nombre, estado en color y vencimiento.
- Exportar CSV (para contabilidad).

### 6.3 Ficha de la tienda — mockup P4

Pestañas (en celular, secciones apiladas):

1. **Resumen**: estado y fechas, plan y precio, dueño(s) con botón **WhatsApp** y correo,
   NIT/razón social, creada el, última actividad, conteos de salud (productos, ventas
   últimos 30 días, personas, sucursales). **Sin** listas de productos ni ventas.
2. **Pagos**: historial (`billing_payments`) con referencia, monto, meses, método, quién;
   **Registrar pago** y **Anular** el último (§6.5).
3. **Plan y funciones**: plan, precio especial, exenta; funciones con interruptor, límite
   y fecha de fin (§8). Mockup P6.
4. **Personas**: quiénes y con qué rol (solo ver; reenviar invitación del dueño si se
   perdió el acceso). **Hecho así:** el dueño no se invita (se registra solo), así que lo
   que se envía es el enlace de "Olvidé mi contraseña" al correo de la persona; el personal
   nunca ve ni pone contraseñas.
5. **Historial**: lo del registro para esa tienda (cobro, funciones, bloqueos).
6. **Zona de cuidado** (al final, separada): bloquear/desbloquear, extender gracia.
   Bloquear pide escribir el nombre de la tienda y un motivo (mockup P7).

### 6.4 Por cobrar (bandeja) — mockup P5

- Una fila por **solicitud de pago** abierta: tienda, plan, monto esperado, cuándo la
  pidió, estado de la tienda. Botones: **WhatsApp** (mensaje con el monto ya escrito) y
  **Registrar pago**.
- Al registrar el pago, la solicitud se cierra sola. También se puede descartar con
  motivo ("pagará el lunes").
- **Aviso al admin**: cuando un dueño toca "Pagar ahora" se crea la solicitud y sale un
  correo a quien tenga `platform.payments.record` (una vez por solicitud).
- Segunda pestaña **Pagos**: todos los pagos con filtro por fecha y total del periodo;
  exportar CSV.

### 6.5 Registrar y anular un pago — mockup P5

- **Registrar** (hoja en celular, diálogo en PC): referencia (obligatoria; se pega desde
  el banco), monto **ya llenado** con el precio vigente × meses, meses (1, 3, 6, 12),
  método (QR, transferencia, efectivo), fecha del pago (hoy por defecto). Muestra **antes
  de confirmar**: "Queda al día hasta el 22/01/2027 · se aplicarán 3 ventas en espera".
  Usa el mismo `ActivateSubscription` ya en producción (idempotente por referencia).
- Si el monto no coincide con el precio esperado, aviso amarillo (no bloquea: puede haber
  descuento) y se pide una nota.
- **Anular** (solo el último pago de la tienda, con motivo): vuelve la fecha de
  vencimiento a la que tenía antes (se guarda en el pago), marca el pago como anulado (no
  se borra) y lo registra. Si la tienda queda vencida, entra en gracia o consulta según
  las reglas de siempre.

### 6.6 Planes y precios — mockup P6

- Catálogo: **Estándar** y **Multi-sucursal** (D-B1 del plan de sucursales: base + monto
  por sucursal extra), con precio mensual en Bs, funciones incluidas y si está a la venta.
- **Cambiar un precio no toca lo cobrado**: aplica a los próximos periodos; las tiendas
  con precio especial lo conservan. Se puede elegir "solo tiendas nuevas" (mantener el
  precio a las actuales).
- El precio vigente de una tienda = precio especial si tiene, si no el del plan (+
  sucursales extra). Es lo que se precarga al registrar un pago y lo que suma el ingreso
  mensual.

### 6.7 Funciones — mockup P6

- Lista de funciones (`multi_branch`, `transfers`, `consolidated_reports`, …) con su
  descripción, en qué planes vienen y cuántas tiendas la tienen.
- Muestra si el **interruptor global** del despliegue está encendido (solo lectura: se
  cambia en Dokploy). Una función prendida para una tienda no hace nada si el global está
  apagado, y la pantalla lo dice.

### 6.8 Registro (auditoría) y equipo — mockup P7

- **Registro**: todas las acciones del personal, filtrables por persona, tienda, tipo y
  fecha; muestra antes/después y motivo. No se puede editar ni borrar desde la app.
- **Equipo** (cuando haya más personas): invitar con rol de plataforma, quitar acceso.
  **Hecho (A4):** la persona primero crea su cuenta; el admin le da el rol, lo cambia o se lo
  quita, con motivo. Nunca queda la plataforma sin admin.

## 7. Datos (resumen)

```
users.platform_role        → null | "admin" | "billing" | "support"   (reemplaza is_platform_admin)

plans                      → code, name, monthly_price, extra_branch_price, currency,
                             is_public, created_at   (cambiar precio = nueva fila vigente desde)
stores.plan_code           → plan de la tienda (por defecto "standard")
stores.custom_price, custom_price_reason
stores.billing_exempt, billing_exempt_reason   (reemplaza el 2099)

billing_payments (+)       → method, status ("confirmed" | "voided"), previous_next_billing_date,
                             voided_by, voided_at, void_reason, internal_note
payment_requests           → store_id, requested_by, requested_at, expected_amount, plan_code,
                             status ("open" | "paid" | "dismissed"), closed_by, closed_at, note

store_features             → (del plan de sucursales; si este va antes, se crea aquí igual)

platform_audit_log         → actor_id, actor_email, action, store_id, before, after, reason,
                             ip, user_agent, created_at   (solo insertar)
```

- **Lo que ve el cliente vs. lo interno.** `billing_audit_log` sigue siendo el historial
  de cobro de la tienda, pero el dueño ve **solo textos fijos** según el tipo ("Pago
  registrado · 1 mes", "Plazo extendido hasta el 30/12") y **nunca** el motivo libre ni el
  correo del personal ("Equipo de Tu Tiendamiga"). Las notas internas van a
  `platform_audit_log` / `internal_note`.
- **Exenta** reemplaza el `2099`: la regla de acceso la trata como al día, la mora
  automática y los correos la ignoran, y no suma al ingreso. Tu tienda pasa a exenta en la
  migración (la que tenga `next_billing_date >= 2099-01-01`).
- **Ingreso mensual** se calcula al vuelo con el precio vigente; no se guarda.

## 8. Funciones y planes juntos

- Una tienda tiene una función si: **global encendido** y (**su plan la incluye** o tiene
  una fila manual en `store_features` prendida y vigente).
- Fila manual: interruptor, límite (p. ej. 3 sucursales), **fecha de fin** (prueba de
  Multi-sucursal por 30 días), nota y quién. Una fila manual gana sobre el plan (para
  regalar o quitar algo a un cliente puntual).
- Apagar una función aplica las reglas de bajar de plan del plan de sucursales (§6.10
  allí): nada se borra; lo extra queda en solo lectura. La pantalla lo advierte antes.
- Todo cambio queda en el registro.

## 9. Seguridad

### 9.1 La cuenta de plataforma es la más valiosa

- **Segundo factor obligatorio** (TOTP de Supabase Auth) para entrar a Plataforma: sin
  `aal2` en el token, las rutas `/platform/*` responden 403 "Activa la verificación en dos
  pasos". La tienda propia sigue funcionando sin él.
  **Pospuesto (2026-12-22, decisión del dueño del producto).** Mientras no esté, lo
  compensan: las alertas por correo de abajo, los límites por persona, el Registro con IP y
  equipo, un equipo chico y una contraseña fuerte y única en las cuentas de plataforma.
  Retomarlo antes de sumar a alguien de fuera del equipo de confianza.
- **Correo de alerta** a todos los admins en acciones sensibles: bloquear, cambiar roles,
  anular un pago, cambiar precios.
- Límite de intentos y registro de IP y equipo en cada acción. **Hecho:** 30 cambios y 300
  lecturas por minuto por persona (en memoria de cada worker), además del límite global por IP.
- **Hecho (A4):** el correo de alerta sale en bloquear o desbloquear, sumar, cambiar o quitar
  a alguien del equipo, anular un pago, cambiar precios de un plan y marcar una tienda sin
  cobro; dice quién, desde qué IP y equipo, y el motivo.

### 9.2 Mínimo privilegio y motivo

- Cada endpoint pide un **permiso**; la web esconde lo que no se puede, pero **la API
  decide** (como con el modo consulta).
- Motivo obligatorio en todo lo que cambia el acceso o el dinero; confirmación escribiendo
  el nombre para bloquear.

### 9.3 Separado de la tienda

- `/api/v1/platform/*` con su propia dependencia (`require_platform_permission`): no usa
  `get_current_user_context` ni la regla de acceso de la tienda propia. Los endpoints de
  hoy (`/billing/admin/...`) pasan ahí; los viejos quedan un tiempo como alias y luego se
  borran. **Hecho:** los alias se quitaron en A4.
- Un test recorre todas las rutas `/platform/*` y verifica que exigen permiso y segundo
  factor (como el que ya recorre las rutas de la tienda).

### 9.4 Datos del cliente y acceso de soporte (fase opcional)

- En Plataforma **no** se listan productos, ventas, clientes ni caja de otras tiendas;
  solo conteos y fechas para saber si la tienda está viva.
- Si un día hace falta ver la tienda como la ve el dueño (soporte): el dueño lo permite
  desde Configuración por 24 h, el acceso es **solo lectura**, con franja naranja "Soporte
  viendo la tienda", se registra cada vista y el dueño puede cortarlo. No en las primeras
  fases.

## 10. API (resumen)

```
GET    /platform/me                         persona, rol, permisos, si tiene 2FA
GET    /platform/overview                   números del resumen y pendientes
GET    /platform/stores?q=&state=&plan=&feature=&page=
GET    /platform/stores/{id}                ficha (sin datos de negocio)
GET    /platform/stores/{id}/payments
POST   /platform/stores/{id}/payments       = ActivateSubscription (ya existe)
POST   /platform/payments/{id}/void
POST   /platform/stores/{id}/grace          (ya existe)
PATCH  /platform/stores/{id}/plan           plan, precio especial, exenta
PUT    /platform/stores/{id}/features/{key} interruptor, límite, fecha de fin, nota
POST   /platform/stores/{id}/block | /unblock
GET    /platform/payment-requests?status=open
POST   /platform/payment-requests/{id}/dismiss
GET    /platform/payments?from=&to=         + CSV
GET    /platform/plans | PUT /platform/plans/{code}
GET    /platform/audit?actor=&store=&action=&from=&to=   + /platform/audit/actors
GET    /platform/stores?…&feature=&inactive=&format=csv
GET    /platform/stores/{id}/people         personas e invitaciones (solo ver)
POST   /platform/stores/{id}/people/access-link   enlace de "Olvidé mi contraseña"
GET    /platform/team | POST /platform/team | PUT /platform/team/{id} | POST …/{id}/remove
POST   /billing/checkout                    (del dueño: ahora crea la solicitud y avisa)
```

## 11. Celular y PC

- Pensado **primero para celular**: el caso más común es verificar un pago desde la app
  del banco y registrarlo en el momento. "Por cobrar → Registrar pago" son 3 toques.
- Toques de 44 px, hojas desde abajo, montos grandes, nada que necesite pasar el mouse.
- En PC: menú lateral propio, tablas con columnas y filtros, ficha con pestañas, atajos
  de teclado opcionales (`/` buscar).
- Mismos colores, letra (Inter), radios y componentes que la app (mockups de los planes
  anteriores). Plataforma se distingue solo por la etiqueta amarilla
  PLATAFORMA y la franja "Volver a mi tienda", no por otros colores.

## 12. Riesgos y cómo se resuelven

| Riesgo | Mitigación |
|---|---|
| El admin queda fuera porque su propia tienda venció (ya pasó) | Rutas `/platform/*` no evalúan la tienda propia (§4, §9.3); test que lo verifica |
| Robo de la cuenta de plataforma = control de todas las tiendas | 2FA obligatorio, alertas por correo, registro con IP, roles con mínimo privilegio, sesiones cortas en Plataforma |
| Confundir "mi tienda" con "la tienda de otro" y actuar en la equivocada | Espacio separado con etiqueta PLATAFORMA y franja fija; la ficha muestra el nombre grande; confirmar mostrando nombre y monto |
| Registrar un pago en la tienda equivocada o con monto erróneo | Vista previa antes de confirmar, aviso si el monto no coincide, **Anular** el último pago con motivo, referencia única |
| Dos admins registran el mismo pago | Ya resuelto: referencia única por tienda (idempotente) |
| Notas internas visibles para el cliente (pasa hoy) | El dueño ve textos fijos; notas en `platform_audit_log` / `internal_note`; corrección en la Fase A0 |
| Ver datos privados de los clientes (productos, ventas) | No se muestran; solo conteos. Acceso de soporte solo con permiso del dueño, temporal y registrado |
| Cambiar un precio y cobrar distinto a quien ya pagó | El precio va guardado en cada pago; cambios aplican a periodos nuevos; opción de mantener el precio a las actuales |
| Apagar una función y "romper" una tienda con varias sucursales | Reglas de bajar de plan (nada se borra, solo lectura) y advertencia previa |
| Encender una función por tienda con el global apagado y creer que funciona | La pantalla de funciones muestra el estado del global |
| Endpoint nuevo de plataforma sin permiso | Dependencia obligatoria + test que recorre todas las rutas |
| Aviso de "pidió pagar" que nadie ve | Correo al personal de cobranza + contador en el Resumen y en la barra |
| Romper lo ya probado (modo consulta, cobro) | Se reusa `ActivateSubscription` y `ExtendGrace`; tests actuales intactos; alias de las rutas viejas hasta quitarlas |
| Migrar `is_platform_admin` y el `2099` | Migración que mapea `true → admin` y `next_billing_date >= 2099 → exenta`, reversible; se prueba con el backup |

## 13. Fases

| Fase | Qué | Para quién | Estimado |
|---|---|---|---|
| **A0. Base segura** | `platform_role`, rutas `/platform/*` sin depender de la tienda propia, `platform_audit_log`, permisos, historial del dueño con textos fijos (corrige la filtración), `billing_exempt` (migra el 2099), anular pago | Nada visible salvo el arreglo del historial | 2–3 días |
| **A1. Panel para cobrar** | Espacio Plataforma (selector, armazón celular/PC), Resumen, Tiendas, Ficha (resumen, pagos, historial, zona de cuidado), Por cobrar con `payment_requests` y correo al admin, Registrar/Anular pago | Tú | 4–5 días |
| **A2. Planes y precios** | `plans`, plan y precio especial por tienda, monto precargado, ingreso mensual, exportar CSV | Tú | 2–3 días |
| **A3. Funciones** | Pestaña Plan y funciones, catálogo de funciones, estado del global (requiere `store_features`: se crea aquí si el plan de sucursales aún no llegó) | Tú | 2 días |
| **A4. Seguridad reforzada** | 2FA obligatorio en Plataforma, alertas por correo, equipo de plataforma con roles | Tú y tu equipo | 2–3 días (hecha sin 2FA) |
| **A5. Acceso de soporte** *(opcional)* | Permiso del dueño, solo lectura, franja, registro | Soporte | 3 días |
| **A6. Pasarela** | Webhook del banco → `ActivateSubscription` (ver `docs/pasarela-pagos`) | Automático | plan aparte |

Cada fase en su PR, con tests y probada en local, como S0–S4.

## 14. Orden con los otros planes

1. **A0 + A1** primero (una semana): es el dolor de hoy (activar pagos) y corrige la
   filtración y el riesgo de quedar fuera.
2. Luego el plan de **negocios y sucursales** (Fases 0–2): cuando llegan las membresías,
   el selector ya tiene la sección Plataforma y solo suma negocios.
3. **A2 + A3** junto a las Fases 3 y 5 de sucursales: Multi-sucursal necesita precio y
   funciones administrables.
4. **A4** antes de sumar a otra persona al equipo de plataforma (o antes, si quieres el
   2FA ya).

## 15. Cómo se prueba

- **Permisos**: test que recorre `/platform/*` (sin rol → 403, sin 2FA → 403 cuando exista,
  con permiso → OK) y que ninguna ruta de plataforma use la regla de acceso de la tienda propia.
- **Admin con tienda vencida, archivada o sin tienda**: entra a Plataforma y registra
  pagos.
- **Historial del dueño**: nunca contiene el motivo libre ni correos del personal.
- **Pagos**: registrar (idempotente), anular (vuelve la fecha anterior, queda registro),
  monto distinto (pide nota), solicitud que se cierra sola.
- **Exenta**: la mora y los correos la ignoran; el acceso es completo.
- **Funciones**: plan vs. fila manual vs. global apagado; fecha de fin.
- **Registro**: cada acción deja una fila con antes/después y motivo.
- **Web**: celular (375 px) y PC (1280 px); dueño normal nunca ve "Plataforma".
- **Migración**: `is_platform_admin → platform_role`, `2099 → exenta`, subir/bajar con el
  backup.

## 16. Decisiones

| Id | Decisión | Resultado |
|---|---|---|
| D-P1 | ¿Ruta `/plataforma` o subdominio `admin.`? | Ruta en la misma web (hecho) |
| D-P2 | ¿2FA obligatorio desde A1 o desde A4? | **Pospuesto** por el dueño del producto (2026-12-22); compensado con alertas, límites y registro (§9.1) |
| D-P3 | ¿El personal ve datos de negocio de las tiendas? | No; solo conteos y fechas (hecho). Soporte con permiso del dueño queda para A5 |
| D-P4 | ¿Cobro solo mensual o también anual con descuento? | Mensual; "12 meses" se registra en un pago (hecho). Anual con descuento cuando haya pasarela |
| D-P5 | ¿Quién recibe el correo de "pidió pagar"? | Quien tenga `platform.payments.record`: hoy admin y cobros, una vez por solicitud (hecho) |
| D-P6 | ¿Qué hacer con una solicitud abierta hace 7 días? | Queda en la bandeja, marcada en rojo y contada en el Resumen; no se cierra sola (hecho) |
| D-P7 | Nombre del espacio | "Plataforma"; solo lo ve quien tiene rol de plataforma (hecho) |
