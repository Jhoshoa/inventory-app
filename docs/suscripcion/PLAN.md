# Suscripción, gracia y modo consulta — plan

> Estado: **propuesta para revisar**. No hay código todavía. Mockups en
> [`mockups/`](mockups/) (se abren en el navegador). Fecha: 2026-12-22.
>
> Es independiente del plan de [negocios y sucursales](../negocio-sucursales/PLAN.md): no
> cambia nada de ese plan. Cómo encajan y en qué orden se hacen: §12.

## 1. Objetivo

Que una tienda que no pagó **nunca quede encerrada fuera de su propia información**, que
**nunca se pierda una venta**, y que pagar y volver a la normalidad sea inmediato:

```
Prueba (30 días) ─► gracia de prueba ─► MODO CONSULTA ─► ARCHIVADA
Pagada ─► vence ─► en mora (gracia) ─► MODO CONSULTA ─► ARCHIVADA
                 ▲                        │
                 └──────── paga ──────────┘   (en cualquier punto vuelve a COMPLETO)
```

- Después de la gracia la persona **sigue entrando, consulta y paga**. Solo se bloquea lo
  que cambia datos o cuesta (vender, editar, subir fotos, importar, catálogo público).
- La API es la que bloquea; la interfaz **avisa antes** (franja, botones con candado) y
  solo usa un toast como respaldo.

## 2. Cómo está hoy (revisado en el código)

| Hoy | Dónde |
|---|---|
| Prueba de 30 días al crear la tienda (`trial_expires_at`). | `domain/entities/store.py` (`TRIAL_DAYS = 30`, constante) |
| Trabajo diario 8:00 UTC: prueba vencida → `subscription_status=expired`, `access_status=suspended`. | `trials/expire_trials.py`, `infrastructure/scheduler.py` |
| Trabajo diario: `past_due` con gracia vencida (15 días) → suspendida. | `trials/process_grace_period.py`, `GRACE_PERIOD_DAYS=15` |
| Trabajo diario: suspendida 90 días → `archived` (no borra nada). | `trials/archive_stores.py` |
| Suspendida = **no puede entrar**: el login responde 401 y cada petición también. | `presentation/api/v1/auth.py:237`, `get_current_user_context.py:43` |
| La web trata ese 401 como sesión inválida: manda a `/login?session=expired`. | `apps/web/src/lib/api/client.ts:89` |
| La sincronización, ante cualquier error, deja las ventas en "pending" y reintenta para siempre. | `apps/web/src/lib/offline/syncEngine.ts` |
| Las ventas "rechazadas" se pueden descartar desde el celular. | `syncEngine.ts` (descartar conflicto/rechazada) |
| Catálogo público apagado si la tienda está restringida. | `storefront/get_public_storefront.py` (`is_access_restricted`) |
| Reactivar: el admin marca `active` en el panel; queda en `billing_audit_log`. | `billing/admin_update_billing.py` |
| Pago: el dueño pide pagar por WhatsApp (`POST /billing/checkout`), queda auditado. | `billing/request_manual_payment.py` |
| Avisos: solo una franja (`TrialBanner`) en los 7 últimos días de prueba y en mora. | `apps/web/src/features/trial/components/TrialBanner.tsx` |

## 3. Problemas que resuelve este plan

| # | Problema | Consecuencia |
|---|---|---|
| P1 | Bloqueo total al vencer | El dueño no puede ni ver "Plan y pagos": **no puede pagar** desde la app ni ver sus datos |
| P2 | Ventas sin conexión atrapadas | La API responde 401, quedan "pending" para siempre; si se borra el navegador, **se pierden** |
| P3 | 401 = "sesión vencida" | La web manda al login con un mensaje falso; parece un error |
| P4 | Nadie pasa a mora a una tienda que paga | `past_due` solo lo pone el admin a mano; si se olvida, la tienda sigue activa sin pagar |
| P5 | Regla repetida en 3 lugares y distinta | Login, cada petición y catálogo deciden distinto; entre el vencimiento y las 8:00 UTC el login falla pero las peticiones pasan |
| P6 | `TRIAL_DAYS` duplicado | La entidad usa la constante 30 e ignora `settings.TRIAL_DAYS` |
| P7 | Trabajos diarios por cada worker | Con `WORKERS=2` corren dos veces: auditoría duplicada, posibles choques |
| P8 | Sin avisos por correo | Solo la franja: si no entra en esos días, el corte lo sorprende |
| P9 | Sin forma de dar más días | Para extender la gracia el admin tiene que tocar fechas a mano |

## 4. Niveles de acceso

Un **único cálculo** en el dominio, `access_level(store, now)`, que usan el login, cada
petición, el catálogo público, los trabajos diarios y la web (vía `GET /me/context` o
`GET /billing/status`). Nunca más se decide en otro lado.

| Nivel | Cuándo | Puede | No puede |
|---|---|---|---|
| **Completo** (`full`) | Prueba vigente, pagada, o dentro de una gracia | Todo (en gracia, con aviso) | — |
| **Consulta** (`read_only`) | Terminó la gracia sin pago | Entrar, ver productos, ventas, caja, reportes básicos, **pagar**, exportar sus datos (limitado), enviar ventas sin conexión de antes del corte | Vender, abrir/cerrar caja, crear/editar/borrar, subir fotos, importar, invitar, catálogo público |
| **Archivada** (`archived`) | 90 días en consulta | Entrar solo a **Plan y pagos** y a **exportar** | Todo lo demás |
| **Bloqueada** (`blocked`) | El admin la bloqueó (abuso, fraude): `stores.is_active=false` | Nada (como hoy) | Todo |

Reglas del cálculo (en este orden):
1. `is_active = false` → `blocked`.
2. `archived_at` con valor → `archived`.
3. Gracia vigente (`grace_ends_at > now`, incluida una extensión del admin) → `full`.
4. Prueba vigente o suscripción pagada y no vencida → `full`.
5. Lo demás → `read_only`.

El cálculo es **en vivo** (con la hora actual): no depende de que el trabajo diario haya
corrido. Los trabajos diarios solo **guardan** el estado (para listados, correos y
auditoría).

## 5. Línea de tiempo y valores (configurables)

| Momento | Valor por defecto | Variable |
|---|---|---|
| Prueba | 30 días | `TRIAL_DAYS` (se usa de verdad, P6) |
| Gracia al terminar la prueba | 3 días | `TRIAL_GRACE_DAYS` (nueva) |
| Gracia al vencer un pago | 7 días (hoy 15) | `GRACE_PERIOD_DAYS` (D-S1) |
| De consulta a archivada | 90 días | `STORE_ARCHIVE_AFTER_SUSPENDED_DAYS` |
| Margen para ventas sin conexión | 15 min de tolerancia de reloj; se aceptan hasta 7 días después del corte | `OFFLINE_SALES_CUTOFF_TOLERANCE_MIN`, `OFFLINE_SALES_ACCEPT_DAYS` |

Paso automático a mora (P4): el trabajo diario pone `past_due` y `grace_ends_at` cuando
`next_billing_date` ya pasó. Ya no depende del admin.

## 6. Qué permite cada nivel en la API

### 6.1 Bloqueo por defecto

- Una dependencia global (`require_write_access`) bloquea en `read_only` y `archived`
  **todo POST, PUT, PATCH y DELETE**. Un endpoint nuevo queda protegido aunque nadie se
  acuerde (bloqueo por defecto).
- Las excepciones se marcan **una por una** con `allow_in_read_only` (y
  `allow_in_archived` las pocas que siguen en archivada):

| Escritura permitida en consulta | Archivada |
|---|---|
| Login, renovar sesión, cerrar sesión, cambiar contraseña | ✓ |
| `POST /billing/checkout` (pedir pago) | ✓ |
| `POST /sync/push`, **solo ventas de antes del corte** (§7) | — |
| Endpoints de administrador de la plataforma (no dependen del nivel de la tienda) | ✓ |

- **Lecturas que se bloquean o limitan** aunque sean GET (`deny_in_read_only` o límite):

| Lectura | Consulta | Archivada |
|---|---|---|
| Productos, ventas, caja, estado del plan, historial de pagos | ✓ | Solo plan y pagos |
| Reportes básicos (día, semana) | ✓ | — |
| Reportes pesados (rangos largos, consolidado) | — | — |
| Exportar CSV (dueño) | 1 por día por tipo | 1 por día por tipo |
| Catálogo público y sus pedidos | Apagado | Apagado |
| Firmar subidas o transformar imágenes (Cloudinary) | — | — |

- Un **test recorre todas las rutas** de la app y falla si alguna escritura no está
  bloqueada o marcada explícitamente.

### 6.2 La respuesta

En vez de 401, **402** con un cuerpo fijo que la web reconoce:

```json
{
  "detail": "Tu tienda está en modo consulta. Renueva tu plan para volver a vender.",
  "code": "subscription_read_only",
  "access_level": "read_only",
  "can_pay": true
}
```

`can_pay` es `true` solo para el dueño (el cajero ve "Pídele al dueño que renueve").
`code` puede ser `subscription_read_only`, `subscription_archived` o `store_blocked` (este
último sigue siendo 403).

### 6.3 Imágenes

- Subir fotos ya queda bloqueado (es una escritura).
- Ver fotos: en consulta se sirven **miniaturas pequeñas** (transformación de Cloudinary,
  ~200 px, quedan en caché y cuestan casi nada). Opción por configuración:
  `READ_ONLY_IMAGES=thumb|none` (con `none` se muestra un ícono genérico) (D-S3).

## 7. Ventas sin conexión (nunca se pierde una venta)

- El corte es `read_only_since` (cuándo la tienda pasó a consulta).
- Al sincronizar, cada venta trae `client_created_at` (ya existe):
  - **Antes del corte** (+ 15 min de tolerancia de reloj) y dentro de los 7 días
    siguientes al corte → **se acepta normal** (descuenta stock, entra a su jornada).
  - **Después del corte** → **en espera** (`held`): el servidor **guarda la venta
    completa** en `held_sync_changes` sin aplicarla (no toca stock ni caja) y responde
    `held`. El celular la marca "en espera" (ya está a salvo en el servidor).
  - Al reactivar, las ventas en espera se **aplican en orden** automáticamente; las que
    fallen (p. ej. producto borrado) quedan como conflicto para revisar, como hoy.
- En el celular: estado nuevo `held` en `PendingSale` con el mensaje "Se registrará
  cuando se renueve el plan". **No se puede descartar** una venta en espera.
- ¿Por qué guardarlas en el servidor y no solo en el celular? Si se borra el navegador o
  se pierde el celular, la venta igual está a salvo.
- Antitrampa: como `client_created_at` lo pone el celular, alguien podría "fechar atrás"
  ventas para seguir vendiendo. Por eso solo se aceptan normales durante 7 días después
  del corte; pasado eso todo va a espera.

## 8. Reactivación (al pagar)

1. El pago se confirma: hoy el admin en el panel; mañana la notificación de una pasarela.
   **Los dos llaman al mismo caso de uso**, `ActivateSubscription`.
2. En **una transacción**: `subscription_status=active`, `access_status=active`, se
   borran `read_only_since`/`grace_ends_at`, se calcula `next_billing_date`, y queda en
   `billing_audit_log` (quién, cuándo, monto, referencia).
3. **Idempotente**: con la misma referencia de pago, ejecutarlo dos veces no hace nada
   la segunda vez (clave única en el registro del pago).
4. **Efecto inmediato**: el nivel se calcula en cada petición (sin caché). La web, al
   volver a leer el contexto, quita la franja y activa los botones.
5. Se aplican las **ventas en espera** (§7) en segundo plano.
6. Correo "Tu tienda está activa de nuevo" (plantillas de Brevo ya existentes).
7. **Próximo vencimiento** (D-S2):
   - Pagó **dentro de la gracia** → se mantiene su fecha de siempre (no se regalan días).
   - Pagó **en consulta o archivada** → el mes nuevo empieza el día del pago.
8. Desde archivada también se reactiva igual (los datos nunca se borraron).

**Extender la gracia (P9):** el admin puede dar más días (`grace_ends_at`) con motivo
obligatorio; queda auditado. Sirve para errores nuestros o acuerdos con el cliente.

## 9. Avisos

| Cuándo | Franja en la app | Correo al dueño |
|---|---|---|
| Prueba: faltan 7, 3 y 1 día | Amarilla, se puede cerrar por hoy | ✓ (7 y 1) |
| Prueba terminada → gracia de 3 días | Naranja, fija: "Quedan N días" | ✓ |
| Pago vencido → gracia | Naranja, fija | ✓ al empezar y 1 día antes del corte |
| Modo consulta | Roja suave (fondo claro, texto rojo; solo el botón "Pagar ahora" en rojo fuerte), fija | ✓ |
| A 7 días de archivar | Roja | ✓ |
| Reactivada | **Sin franja.** Un toast verde una sola vez (~6 s, al abrir la app después del pago): "Tu tienda está activa de nuevo" | ✓ |

- Cada correo se envía **una sola vez por periodo** (`billing_notifications` con clave
  única `(store_id, tipo, periodo)`), aunque el trabajo corra dos veces.
- Si el correo está apagado (`EMAIL_ENABLED=false`), solo franja.
- **Estando al día no se muestra ninguna franja.** El próximo pago se ve en Plan y pagos;
  la franja vuelve solo cuando falten 7 días para vencer (amarilla, se puede cerrar).
- El toast de "activa de nuevo" se marca como visto por persona y equipo, para que no
  se repita.

## 10. Interfaz (celular y PC) — mockups S1–S3

Tres capas, cada una con su función:

1. **La API bloquea** (§6). La interfaz nunca es la protección real.
2. **La interfaz avisa antes**, sin esperar el error:
   - **Franja fija** arriba (celular y PC). En consulta no se puede cerrar. Dueño: botón
     **Pagar ahora**. Cajero: "Pídele al dueño que renueve el plan".
   - **Botones de escritura con candado** (crear, editar, borrar, ajustar stock,
     importar, invitar). Al tocarlos se abre una **hoja** (celular) o **diálogo** (PC)
     con la explicación y el botón de pagar. No se esconden: esconderlos parece un error.
   - **Pantallas que solo sirven para escribir** (Vender, Abrir caja, Importar) muestran
     una pantalla completa: "Para vender, reactiva tu plan" con el botón.
   - **Ventas en espera** visibles en Ventas pendientes, sin opción de descartar.
3. **Toast solo como respaldo**: si la API responde 402 (el estado cambió con la app
   abierta), un solo toast "Tu tienda pasó a modo consulta", se vuelve a leer el estado
   (aparece la franja, se activan los candados). No se repite en cada clic.

Cómo se hace sin tocar pantalla por pantalla:
- `GET /billing/status` (y más adelante `/me/context`) trae `access_level`, `can_pay`,
  `grace_ends_at`, `read_only_since`.
- Un hook `useAccess()` → `{ level, canWrite, canPay }`.
- Un componente `<WriteAction>` que envuelve los botones de escritura: se desactiva solo
  y abre la hoja.
- Una pantalla `<ReadOnlyScreen>` para Vender, Caja e Importar.
- El cliente de la API trata el 402 (no redirige al login; P3). El 401 queda solo para
  sesión inválida.
- La sincronización trata `held` y 402 sin quedar en bucle (reintenta al cambiar el
  estado, no cada pocos segundos).

## 11. Cambios técnicos (resumen)

**Base de datos** (todo aditivo):
- `stores.read_only_since`, `stores.grace_ends_at` (nuevas). `access_status` pasa a
  `active | read_only | archived`; migración: `suspended` → `read_only` (reversible).
- `held_sync_changes` (store_id, device_id, client_change_id, payload, created_at,
  applied_at, status) con clave única `(store_id, device_id, client_change_id)`.
- `billing_notifications` (store_id, kind, period_key, sent_at) con clave única.
- `billing_payments` (store_id, reference, amount, paid_at, source, created_by) con
  `UNIQUE (store_id, reference)` para la reactivación idempotente.

**Backend:**
- `access_level()` en `Store` (dominio) y `AccessPolicy` en `presentation/dependencies.py`.
  Reemplaza los chequeos de `auth.py`, `get_current_user_context.py` e
  `is_access_restricted`.
- `require_write_access` global + marcas `allow_in_read_only` / `deny_in_read_only`.
- Error `SubscriptionReadOnlyError` → 402 en `error_handler.py`.
- Trabajos diarios: paso a mora automático, avisos, archivado; con
  `pg_try_advisory_lock` para que corran **una sola vez** aunque haya varios workers (P7).
- `ActivateSubscription` y `ExtendGrace` (admin), con auditoría.
- Sincronización: aceptar/poner en espera según el corte; aplicar en espera al reactivar.

**Web:**
- `useAccess`, `<WriteAction>`, `<ReadOnlyScreen>`, franja nueva (reemplaza `TrialBanner`).
- Cliente de la API: 402 sin redirigir; toast único.
- `syncEngine`: estado `held`, sin descartar, sin bucle.
- Plan y pagos: estado, días que quedan, botón pagar (WhatsApp como hoy).
- Panel de admin: reactivar con referencia, extender gracia.

## 12. Orden de implementación (con el plan de sucursales)

**Recomendación: primero este plan, después el de sucursales.**

1. **Suscripción y modo consulta** (este plan, ~5–6 días).
2. **Negocios y sucursales**, Fases 0 → 6 (~5–6 semanas).

Por qué en este orden:
- **Arregla un riesgo real hoy**: las 2 tiendas en producción pueden perder ventas sin
  conexión o quedar encerradas si vence algo (P1, P2).
- **Es chico e independiente**: no toca stock, sucursales ni membresías.
- **Deja piezas que el plan de sucursales reutiliza** sin rehacer nada:

| Pieza de este plan | Cómo la usa el plan de sucursales |
|---|---|
| `AccessPolicy` (una sola dependencia) | En la Fase 0 pasa a ser parte de `CurrentContext`; `access_level` viaja en `GET /me/context` |
| Bloqueo por defecto de escrituras + test de rutas | Mismo patrón para los permisos por rol y las funciones por negocio |
| 402 con `code` y el interceptor de la web | Mismo manejo para "función no activada" (403 con `code`) |
| Estado `held` de ventas sin conexión | La migración a la base por negocio+sucursal (Fase 0) lo copia tal cual |
| `billing_payments` y `ActivateSubscription` | El cobro de Multi-sucursal escribe `store_features` desde aquí (Fase 5) |

Reglas para que no se pisen:
- El modo consulta **manda sobre todo**: una tienda en consulta no puede usar ninguna
  función de pago, aunque `store_features` la tenga activada. `store_features` **no se
  toca** al entrar en consulta: al pagar vuelve igual.
- Las sucursales en "solo lectura" por bajar de plan (plan de sucursales §6.10) son otra
  cosa (afectan solo a las sucursales extra) y reutilizan `<ReadOnlyScreen>`.

### Fases de este plan

| Fase | Qué | Visible | Estimado |
|---|---|---|---|
| **S0. Base** | `access_level` único, usar `TRIAL_DAYS`, `pg_try_advisory_lock`, tests de lo actual como contrato | Nada | 1 día |
| **S1. Modo consulta en la API** | Bloqueo por defecto, excepciones, 402, test de rutas, catálogo apagado, imágenes, interruptor `READ_ONLY_MODE_ENABLED` | Nada mientras el interruptor esté apagado | 1,5 días |
| **S2. Ventas sin conexión** | Corte, `held_sync_changes`, aplicar al reactivar, `held` en el celular | Solo si una tienda entra en consulta | 1 día |
| **S3. Interfaz** | Franja, `useAccess`, `<WriteAction>`, `<ReadOnlyScreen>`, 402 y toast, Plan y pagos | Tiendas en gracia/consulta | 1,5 días |
| **S4. Ciclo y reactivación** | Mora automática, gracias, avisos por correo, `ActivateSubscription`, extender gracia, panel admin | Dueños y admin | 1 día |

## 13. Producción (2 tiendas con datos)

- **Antes de desplegar**: revisar el estado real de las 2 tiendas
  (`subscription_status`, `trial_expires_at`, `next_billing_date`) para saber qué nivel
  les tocará. Si a alguna le tocaría `read_only` el mismo día, decidir antes (extender
  gracia o reactivar).
- La migración solo **agrega** columnas y tablas y cambia `suspended` → `read_only`
  (reversible). Ensayo con el backup real restaurado, backup justo antes.
- **Interruptor** `READ_ONLY_MODE_ENABLED`: apagado = comportamiento de hoy. Se enciende
  después de probar con una tienda demo puesta a propósito en consulta.
- **Vuelta atrás**: apagar el interruptor (sin redesplegar) o volver al código anterior;
  las columnas nuevas no molestan al código viejo. Las ventas en espera siguen guardadas.

## 14. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Perder ventas sin conexión al entrar en consulta | Antes del corte se aceptan; después quedan **en espera en el servidor** y se aplican al pagar; no se pueden descartar (§7) |
| "Fechar atrás" ventas para seguir vendiendo | Aceptación normal solo 7 días después del corte; luego todo a espera |
| Un endpoint nuevo olvida el bloqueo | Bloqueo por defecto + test que recorre todas las rutas |
| Un GET caro sigue abierto (reportes, exportes, imágenes) | `deny_in_read_only` y límites; miniaturas en caché |
| El dueño no puede pagar | Pagar y ver el plan siempre permitidos, incluso archivada |
| Cortar a un cliente por un error nuestro | Avisos por franja y correo, gracia, extensión de gracia por el admin con motivo |
| Pago registrado dos veces | `billing_payments` con referencia única; reactivación idempotente |
| La web lo toma como sesión vencida | 402 con `code`; el 401 queda solo para sesión inválida |
| Reglas distintas según por dónde se entre | Un solo `access_level`, en vivo |
| Trabajo diario no corrió (contenedor caído a las 8:00) | El nivel se calcula en vivo; el trabajo solo guarda estado y manda correos, y se pone al día en la siguiente corrida |
| Trabajos duplicados con varios workers | `pg_try_advisory_lock`; correos con clave única por periodo |
| Correos que no llegan | La franja en la app es el aviso principal; el correo es extra |
| Pérdida de confianza ("me secuestraron los datos") | Consulta y exportación siempre; nada se borra automáticamente |
| Romper lo ya probado | Interruptor apagado = hoy; tests actuales sin cambiar lo que verifican; nuevos tests por nivel |
| Abuso de pruebas (tienda nueva para otro mes gratis) | Una prueba por persona: si el correo ya fue dueño de una tienda con prueba, la nueva empieza sin prueba (D-S5) |
| Ventas en espera que ya no se pueden aplicar al reactivar | Quedan como conflicto para revisar (flujo de hoy), nunca se borran |

## 15. Cómo se prueba

- **Unidad**: `access_level` para cada combinación (prueba vigente/vencida, gracias,
  mora, pagada, archivada, bloqueada, extensión del admin), con la hora fija.
- **Rutas**: test que lista todas las rutas y verifica bloqueo/excepción por nivel.
- **Sincronización**: venta antes del corte (aceptada), después (en espera), reloj
  adelantado/atrasado, 8 días después del corte, reactivación aplica en orden,
  duplicados.
- **Reactivación**: idempotencia, cálculo de fechas (en gracia vs en consulta), efecto
  inmediato.
- **Trabajos**: dos workers a la vez → una sola corrida y un solo correo.
- **Web**: franja por nivel, candados, hoja, pantalla de Vender bloqueada, 402 con la app
  abierta, dueño vs cajero; a 375, 768 y 1280 px.
- **Lo ya probado**: suite actual sin cambiar lo que verifica, con el interruptor apagado
  y encendido (tienda activa = igual que hoy).

## 16. Decisiones pendientes

| Id | Decisión | Recomendación |
|---|---|---|
| D-S1 | Días de gracia al vencer un pago | 7 (hoy 15) |
| D-S2 | Próximo vencimiento al pagar tarde | En gracia: misma fecha; en consulta: desde el día del pago |
| D-S3 | Fotos en modo consulta | Miniaturas pequeñas (`thumb`) |
| D-S4 | Exportar en consulta | Sí, dueño, 1 por día por tipo |
| D-S5 | Una prueba por persona | Sí |
| D-S6 | ¿El cajero ve la franja de pago? | Sí, con "Pídele al dueño que renueve" (sin botón de pagar) |
