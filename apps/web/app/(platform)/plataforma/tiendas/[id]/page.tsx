import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Mail } from "lucide-react";
import { DataFetchError } from "@/components/ui/DataFetchError";
import {
  getPlatformMe,
  getPlatformStore,
  getStoreAccount,
  getStoreFeatures,
  getStoreHistory,
  getStorePhotoProvider,
  listFeatures,
  getStorePeople,
  listPlans,
  listStorePayments,
} from "@/features/platform/api";
import { StoreFeatureButton } from "@/features/platform/components/StoreFeatureDialog";
import { expiredText, featureStatus, originLabel } from "@/features/platform/featureForm";
import { StorePhotoProviderButton } from "@/features/platform/components/StorePhotoProviderButton";
import { photoProviderSummary } from "@/features/platform/photoProvider";
import { StorePlanButton } from "@/features/platform/components/StorePlanDialog";
import { AddChargeButton, VoidChargeButton } from "@/features/platform/components/ChargeDialogs";
import { CHARGE_STATUS, balanceText } from "@/features/platform/account";
import { RecordPaymentButton } from "@/features/platform/components/RecordPaymentButton";
import {
  AccessLinkButton,
  BlockStoreButton,
  DueDateButton,
  ExtendGraceButton,
  UnblockStoreButton,
  VoidPaymentButton,
} from "@/features/platform/components/ReasonActions";
import { Card, StateBadge, WhatsAppLink, storeHref } from "@/features/platform/components/parts";
import {
  ago,
  changeSummary,
  featureNames,
  dateTime,
  historyReason,
  longDate,
  methodLabel,
  money,
  monthsLabel,
  paymentMessage,
  priceLabel,
  shortDate,
  storeRoleLabel,
} from "@/features/platform/format";
import type { PlatformPermission, PlatformStoreDetail } from "@/features/platform/types";

const TABS = [
  { key: "resumen", label: "Resumen" },
  { key: "pagos", label: "Pagos" },
  { key: "plan", label: "Plan y funciones" },
  { key: "personas", label: "Personas" },
  { key: "historial", label: "Historial", permission: "platform.audit.read" as PlatformPermission },
];

/** Ficha de la tienda (PLAN §6.3, mockup P4). Solo cobro y conteos: nunca productos ni ventas. */
export default async function PlatformStorePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const rawTab = (await searchParams).tab;
  const [store, me] = await Promise.all([getPlatformStore(id), getPlatformMe()]);
  if (!store.ok) {
    if (store.error.status === 404 || store.error.status === 422) notFound();
    return <DataFetchError resource="la tienda" error={store.error.message} />;
  }
  const can = (permission: PlatformPermission) => (me.ok ? me.data.permissions.includes(permission) : false);
  const tabs = TABS.filter((tab) => !tab.permission || can(tab.permission));
  const tab = tabs.find((t) => t.key === rawTab)?.key ?? "resumen";
  const s = store.data;
  const payable = can("platform.payments.record") && !s.billing_exempt && s.state !== "blocked" && s.state !== "archived";

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/plataforma/tiendas"
        className="-ml-1 inline-flex min-h-9 w-fit items-center gap-0.5 rounded-[10px] pr-2 text-[13px] font-semibold text-text-muted hover:text-text-strong"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        Tiendas
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">{s.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <StateBadge store={s} />
            {s.open_request_at ? (
              <span className="rounded-full bg-status-dangerBg px-2 py-0.5 text-xs font-bold text-status-danger">
                Pidió pagar {ago(s.open_request_at)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <WhatsAppLink phone={s.phone} text={paymentMessage(s, s.monthly_amount)} />
          {payable ? <RecordPaymentButton store={s} /> : null}
        </div>
      </div>

      <nav aria-label="Secciones de la ficha" className="-mx-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-app-border px-4 sm:mx-0 sm:px-0">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={storeHref(s, t.key === "resumen" ? undefined : t.key)}
            aria-current={tab === t.key ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${
              tab === t.key ? "border-brand-700 text-text-strong" : "border-transparent text-text-muted hover:text-text-strong"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "resumen" ? <Summary store={s} can={can} /> : null}
      {tab === "pagos" ? <Payments storeId={s.id} canVoid={can("platform.payments.void")} /> : null}
      {tab === "plan" ? (
        <div className="flex flex-col gap-4">
          <PlanTab store={s} canEdit={can("platform.billing.manage")} />
          <AccountCard store={s} canEdit={can("platform.billing.manage")} />
          <FeaturesCard store={s} canEdit={can("platform.features.manage")} />
          <PhotoProviderCard store={s} canEdit={can("platform.features.manage")} />
        </div>
      ) : null}
      {tab === "personas" ? <People storeId={s.id} /> : null}
      {tab === "historial" ? <History storeId={s.id} /> : null}
    </div>
  );
}

const CHARGE_TONE = {
  success: "bg-status-successBg text-status-success",
  warning: "bg-status-warningBg text-status-warning",
  danger: "bg-status-dangerBg text-status-danger",
  muted: "bg-app-surface-muted text-text-muted",
} as const;

/** Cuenta de cobro (Fase 5b): saldo y cargos con sus líneas guardadas. */
async function AccountCard({ store: s, canEdit }: { store: PlatformStoreDetail; canEdit: boolean }) {
  const result = await getStoreAccount(s.id);
  if (!result.ok) return <DataFetchError resource="la cuenta" error={result.error.message} />;
  const account = result.data;
  const balance = balanceText(account.balance, money);
  return (
    <Card
      title="Cuenta"
      action={canEdit && !s.billing_exempt ? <AddChargeButton storeId={s.id} storeName={s.name} /> : null}
    >
      <p className={`inline-flex rounded-full px-2.5 py-1 text-sm font-bold ${CHARGE_TONE[balance.tone]}`}>{balance.text}</p>
      <p className="mt-2 text-xs text-text-muted">
        Cada pago arma los cargos de sus meses con las líneas de ese momento. Saldo = pagado − cargado (desde la Fase 5b; los
        pagos anteriores no cuentan). El pago sugerido ya suma lo que debe y descuenta lo que tiene a favor.
      </p>
      {account.charges.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">Todavía no hay cargos.</p>
      ) : (
        <ul className="mt-3 divide-y divide-app-border">
          {account.charges.map((c) => {
            const status = CHARGE_STATUS[c.status];
            return (
              <li key={c.id} className="flex flex-col gap-1 py-2.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`min-w-0 font-semibold ${c.status === "void" ? "text-text-muted line-through" : "text-text-strong"}`}>
                    {c.concept}
                  </span>
                  <span className="shrink-0 tabular-nums font-bold text-text-strong">{money(c.amount)}</span>
                </div>
                <ul className="text-xs text-text-muted">
                  {c.lines.map((line, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>
                        {line.concept}
                        {line.quantity > 1 || line.kind === "extra_branches" ? ` · ${line.quantity} × ${money(line.unit_price)}` : ""}
                      </span>
                      <span className="tabular-nums">{money(line.amount)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                  <span className={`rounded-full px-2 py-0.5 font-bold ${CHARGE_TONE[status.tone]}`}>{status.text}</span>
                  {c.status === "partial" ? <span>falta {money(c.remaining)}</span> : null}
                  <span>
                    {shortDate(c.created_at)} · {c.created_by_email}
                  </span>
                  {c.void_reason ? <span>· {c.void_reason}</span> : null}
                  {canEdit && c.kind === "adjustment" && c.status !== "void" ? <VoidChargeButton chargeId={c.id} concept={c.concept} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-[#F2F4F7] py-2.5 text-sm first:border-t-0">
      <dt className="text-text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-semibold text-text-strong">{children}</dd>
    </div>
  );
}

function Summary({ store: s, can }: { store: PlatformStoreDetail; can: (p: PlatformPermission) => boolean }) {
  const graceMax = can("platform.grace.extend") ? 30 : can("platform.grace.extend_short") ? 7 : 0;
  const showGrace = graceMax > 0 && !s.billing_exempt && s.state !== "blocked" && s.state !== "archived";
  const blockable = can("platform.stores.block") && s.state !== "archived";
  const dueEditable = can("platform.billing.manage") && !s.billing_exempt && s.state !== "blocked";

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Cobro">
        <dl>
          <Row label="Estado">
            <StateBadge store={s} />
          </Row>
          <Row label="Precio">{priceLabel(s)}</Row>
          {s.billing_exempt && s.billing_exempt_reason ? <Row label="Por qué sin cobro">{s.billing_exempt_reason}</Row> : null}
          {s.state === "trial" ? <Row label="Prueba hasta">{longDate(s.trial_expires_at)}</Row> : null}
          {!s.billing_exempt && s.state !== "trial" ? <Row label="Próximo cobro">{longDate(s.next_billing_date)}</Row> : null}
          {s.grace_ends_at && (s.state === "grace" || s.state === "read_only") ? <Row label="Gracia hasta">{longDate(s.grace_ends_at)}</Row> : null}
          {s.read_only_since ? <Row label="En consulta desde">{longDate(s.read_only_since)}</Row> : null}
          {s.archive_at ? <Row label="Se archiva el">{longDate(s.archive_at)}</Row> : null}
          {s.held_sales ? <Row label="Ventas en espera">{s.held_sales}</Row> : null}
          <Row label="Último pago">
            {s.last_payment
              ? `${longDate(s.last_payment.paid_at)} · ${money(s.last_payment.amount)} · ${monthsLabel(s.last_payment.months)}`
              : "—"}
          </Row>
        </dl>
      </Card>

      <Card title="Dueño y facturación">
        <ul className="flex flex-col gap-2">
          {s.owners.length ? (
            s.owners.map((owner) => (
              <li key={owner.email} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-text-strong">{owner.full_name ?? "Sin nombre"}</span>
                  <span className="block truncate text-xs text-text-muted">{owner.email}</span>
                </span>
                <a
                  href={`mailto:${owner.email}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-control border border-app-borderStrong px-3 text-sm font-semibold text-text-strong hover:bg-app-surface-muted"
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Correo
                </a>
              </li>
            ))
          ) : (
            <li className="text-sm text-text-muted">Sin dueño activo.</li>
          )}
        </ul>
        <dl className="mt-3">
          <Row label="Teléfono">{s.phone ?? "—"}</Row>
          <Row label="NIT">{s.billing_nit ?? "—"}</Row>
          <Row label="Razón social">{s.billing_razon_social ?? "—"}</Row>
          <Row label="Correo de facturación">{s.billing_email ?? "—"}</Row>
          <Row label="Creada el">{longDate(s.created_at)}</Row>
        </dl>
      </Card>

      <Card title="Uso" className="lg:col-span-2">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Productos", s.health.products],
            ["Ventas (30 días)", s.health.sales_30d],
            ["Personas", s.health.users],
            ["Última venta", ago(s.health.last_sale_at)],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-[12px] bg-app-surface-muted p-3">
              <dt className="text-xs font-semibold text-text-muted">{label}</dt>
              <dd className="mt-1 text-lg font-extrabold text-text-strong">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-text-muted">Solo conteos. Desde Plataforma no se ven los productos ni las ventas de la tienda.</p>
      </Card>

      {showGrace || blockable || dueEditable ? (
        <section aria-label="Zona de cuidado" className="rounded-card border border-status-dangerBorder bg-app-surface p-4 lg:col-span-2">
          <h2 className="text-base font-bold text-status-danger">Zona de cuidado</h2>
          <p className="mt-1 text-sm text-text-muted">Cada acción pide un motivo y queda en el registro.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {dueEditable ? <DueDateButton store={s} /> : null}
            {showGrace ? <ExtendGraceButton store={s} maxDays={graceMax} /> : null}
            {blockable ? s.state === "blocked" ? <UnblockStoreButton store={s} /> : <BlockStoreButton store={s} /> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

async function Payments({ storeId, canVoid }: { storeId: string; canVoid: boolean }) {
  const result = await listStorePayments(storeId);
  if (!result.ok) return <DataFetchError resource="los pagos" error={result.error.message} />;
  const items = result.data.items;
  if (!items.length) return <Card><p className="text-sm text-text-muted">Todavía no hay pagos registrados.</p></Card>;
  return (
    <Card>
      <ul className="flex flex-col">
        {items.map((p, index) => {
          const voided = p.status === "voided";
          return (
            <li key={p.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 py-3 ${index ? "border-t border-[#F2F4F7]" : ""}`}>
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] font-bold ${voided ? "text-text-muted line-through" : "text-text-strong"}`}>
                  {money(p.amount)} · {monthsLabel(p.months)}
                </span>
                <span className="block text-xs text-text-muted">
                  {longDate(p.paid_at)} · {p.reference} · {methodLabel(p.method)} · {p.recorded_by_email}
                </span>
                {p.internal_note ? <span className="block text-xs text-text-body">Nota: {p.internal_note}</span> : null}
                {voided ? (
                  <span className="mt-0.5 block text-xs font-semibold text-status-danger">
                    Anulado {p.voided_at ? longDate(p.voided_at) : ""} por {p.voided_by_email}: {p.void_reason}
                  </span>
                ) : null}
              </span>
              {canVoid && p.can_void ? <VoidPaymentButton payment={p} /> : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-text-muted">Solo se puede anular el último pago. Un pago anulado no se borra.</p>
    </Card>
  );
}

/** Personas (§6.3): quiénes y con qué rol. Solo ver: lo administra el dueño desde su tienda. */
async function People({ storeId }: { storeId: string }) {
  const result = await getStorePeople(storeId);
  if (!result.ok) return <DataFetchError resource="las personas" error={result.error.message} />;
  const { people, invitations } = result.data;
  return (
    <Card title="Personas" action={<span className="text-xs text-text-muted">Solo ver · las administra el dueño</span>}>
      {people.length === 0 ? (
        <p className="text-sm text-text-muted">Nadie todavía.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-app-border">
          {people.map((person) => (
            <li key={person.email} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-text-strong">{person.full_name || person.email}</p>
                {person.full_name ? <p className="truncate text-xs text-text-muted">{person.email}</p> : null}
              </div>
              <span className="rounded-full bg-app-surface-muted px-2 py-0.5 text-xs font-semibold text-text-body">
                {storeRoleLabel(person.role)}
              </span>
              {person.is_active ? null : (
                <span className="rounded-full bg-status-dangerBg px-2 py-0.5 text-xs font-semibold text-status-danger">Desactivada</span>
              )}
              <span className="w-full text-xs text-text-muted sm:w-auto">
                Última entrada: {person.last_login_at ? ago(person.last_login_at) : "nunca"}
              </span>
              {person.is_active ? <AccessLinkButton storeId={storeId} email={person.email} /> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-text-muted">
        ¿Alguien perdió el acceso? También puede tocar “Olvidé mi contraseña” al iniciar sesión.
      </p>
      {invitations.length ? (
        <div className="mt-4">
          <h3 className="text-sm font-bold text-text-strong">Invitaciones pendientes</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-text-body">
            {invitations.map((invitation) => (
              <li key={invitation.email}>
                {invitation.email} · {storeRoleLabel(invitation.role)} · enviada {ago(invitation.sent_at)} · vence{" "}
                {longDate(invitation.expires_at)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

async function History({ storeId }: { storeId: string }) {
  const [result, catalog] = await Promise.all([getStoreHistory(storeId), listFeatures()]);
  const names = featureNames(catalog.ok ? catalog.data.items : []);
  if (!result.ok) return <DataFetchError resource="el historial" error={result.error.message} />;
  const items = result.data.items;
  const inLog = (
    <Link href={`/plataforma/registro?store_id=${storeId}`} className="text-sm font-semibold text-brand-700 hover:underline">
      Ver en el Registro (IP, equipo y filtros)
    </Link>
  );
  if (!items.length)
    return (
      <Card>
        <p className="text-sm text-text-muted">Sin cambios de cobro todavía.</p>
        <p className="mt-2">{inLog}</p>
      </Card>
    );
  return (
    <Card>
      <p className="mb-1">{inLog}</p>
      <ul className="flex flex-col">
        {items.map((entry, index) => {
          const reason = historyReason(entry.reason);
          const summary = changeSummary(entry.old_values, entry.new_values, names);
          return (
            <li key={entry.id} className={`py-3 ${index ? "border-t border-[#F2F4F7]" : ""}`}>
              <p className="text-sm">
                <span className={reason.isNote ? "text-text-body" : "font-semibold text-text-strong"}>
                  {reason.isNote ? `“${reason.label}”` : reason.label}
                </span>
              </p>
              {summary ? <p className="text-xs text-text-body">{summary}</p> : null}
              <p className="text-xs text-text-muted">
                {entry.changed_by_email} · {dateTime(entry.created_at)}
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

async function PlanTab({ store: s, canEdit }: { store: PlatformStoreDetail; canEdit: boolean }) {
  const plans = await listPlans();
  const items = plans.ok ? plans.data.items : [];
  const plan = items.find((p) => p.code === s.plan_code);
  return (
    <Card title="Plan y precio" action={canEdit && items.length ? <StorePlanButton store={s} plans={items} /> : null}>
      <dl>
        <Row label="Plan">{s.plan_name ?? s.plan_code}</Row>
        <Row label="Precio del plan">{plan ? `${money(plan.monthly_price)} al mes` : "—"}</Row>
        <Row label="Precio especial">{s.custom_price ? `${money(s.custom_price)} al mes` : "No"}</Row>
        {s.custom_price && s.custom_price_reason ? <Row label="Por qué">{s.custom_price_reason}</Row> : null}
        <Row label="Promoción">
          {s.promotion ? (
            <Link href="/plataforma/promociones" className="font-bold text-brand-700 hover:underline">
              {s.promotion.name} · {money(s.promotion.monthly_price)} hasta el {shortDate(s.promotion.ends_at)}
            </Link>
          ) : (
            "No"
          )}
        </Row>
        <Row label="Sin cobro">{s.billing_exempt ? `Sí${s.billing_exempt_reason ? ` · ${s.billing_exempt_reason}` : ""}` : "No"}</Row>
        <Row label="Sucursales activas">{s.active_branches ?? 1}</Row>
        <Row label="Paga al mes">{s.billing_exempt ? "Nada" : s.monthly_amount ? money(s.monthly_amount) : "—"}</Row>
      </dl>
      {(s.price_lines ?? []).length > 1 ? (
        <ul aria-label="Detalle de lo que paga" className="mt-2 flex flex-col gap-1 rounded-control bg-app-surface-muted px-3 py-2 text-sm">
          {(s.price_lines ?? []).map((line) => (
            <li key={line.concept} className="flex justify-between gap-3">
              <span className="text-text-body">
                {line.concept}
                {line.quantity > 1 || line.kind === "extra_branches" ? (
                  <span className="text-text-muted">
                    {" "}
                    · {line.quantity} × {money(line.unit_price)}
                  </span>
                ) : null}
              </span>
              <span className="tabular-nums font-semibold text-text-strong">{money(line.amount)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-text-muted">
        El precio especial gana sobre cualquier promoción, y la promoción sobre el precio del plan. «Paga al mes» es lo que se llena
        al registrar un pago y lo que suma el ingreso mensual.
      </p>
    </Card>
  );
}

const TONE = {
  success: "bg-status-successBg text-status-success",
  warning: "bg-status-warningBg text-status-warning",
  muted: "bg-app-surface-muted text-text-muted",
} as const;

/** Funciones de la tienda (PLAN §8, mockup P6 A): origen, límite y hasta cuándo. */
/** Dónde se guardan sus fotos nuevas (Cloudinary o Cloudflare R2). */
async function PhotoProviderCard({ store: s, canEdit }: { store: PlatformStoreDetail; canEdit: boolean }) {
  const result = await getStorePhotoProvider(s.id);
  if (!result.ok) return <DataFetchError resource="dónde van las fotos" error={result.error.message} />;
  return (
    <Card
      title="Fotos"
      action={canEdit ? <StorePhotoProviderButton storeId={s.id} storeName={s.name} current={result.data} /> : null}
    >
      <p className="text-[15px] font-semibold text-text-strong">{photoProviderSummary(result.data)}</p>
      <p className="mt-1 text-xs text-text-muted">
        Solo las fotos nuevas van ahí; las que ya tiene se siguen viendo donde están.
      </p>
    </Card>
  );
}

async function FeaturesCard({ store: s, canEdit }: { store: PlatformStoreDetail; canEdit: boolean }) {
  const result = await getStoreFeatures(s.id);
  if (!result.ok) return <DataFetchError resource="las funciones" error={result.error.message} />;
  const items = result.data.items;
  const manualNotes = items.filter((f) => f.origin === "manual" && f.note);
  const expired = items.filter((f) => expiredText(f, longDate));
  const globalOff = items.some((f) => f.entitled && !f.global_on);

  return (
    <Card title="Funciones">
      <ul className="flex flex-col md:hidden">
        {items.map((f) => {
          const status = featureStatus(f);
          return (
            <li key={f.key} className="flex items-center gap-3 border-t border-[#F2F4F7] py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-text-strong">{f.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                  <span className={`rounded-full px-2 py-0.5 font-bold ${TONE[status.tone]}`}>{status.label}</span>
                  {f.origin ? originLabel(f.origin) : null}
                  {f.limit ? ` · ${f.limit} ${f.limit_label}` : ""}
                  {f.expires_at ? ` · hasta ${longDate(f.expires_at)}` : ""}
                  {f.origin !== "manual" && f.expired_at ? ` · venció ${longDate(f.expired_at)}` : ""}
                  {f.charged && f.addon_price ? ` · complemento ${money(f.addon_price)}/mes` : ""}
                </p>
              </div>
              {canEdit ? <StoreFeatureButton storeId={s.id} storeName={s.name} feature={f} /> : null}
            </li>
          );
        })}
      </ul>

      <table className="hidden w-full text-sm md:table">
        <thead className="text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
          <tr>
            <th className="py-2 pr-3">Función</th>
            <th className="py-2 pr-3">Estado</th>
            <th className="py-2 pr-3">Origen</th>
            <th className="py-2 pr-3">Límite</th>
            <th className="py-2 pr-3">Hasta</th>
            {canEdit ? <th className="py-2" /> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((f) => {
            const status = featureStatus(f);
            return (
              <tr key={f.key} className="border-t border-[#F2F4F7]">
                <td className="py-3 pr-3 font-semibold text-text-strong">
                  {f.name}
                  {f.charged && f.addon_price ? (
                    <span className="block text-xs font-normal text-text-muted">Complemento {money(f.addon_price)}/mes</span>
                  ) : null}
                </td>
                <td className="py-3 pr-3">
                  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${TONE[status.tone]}`}>{status.label}</span>
                </td>
                <td className="py-3 pr-3 text-text-body">{originLabel(f.origin)}</td>
                <td className="py-3 pr-3 text-text-body">{f.limit ? `${f.limit} ${f.limit_label}` : "—"}</td>
                <td className="py-3 pr-3 text-text-body">
                  {f.expires_at ? (
                    longDate(f.expires_at)
                  ) : f.expired_at ? (
                    <span className="text-text-muted">Venció {longDate(f.expired_at)}</span>
                  ) : (
                    "—"
                  )}
                </td>
                {canEdit ? (
                  <td className="py-3 text-right">
                    <StoreFeatureButton storeId={s.id} storeName={s.name} feature={f} />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>

      {manualNotes.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-xs text-text-muted">
          {manualNotes.map((f) => (
            <li key={f.key}>
              <strong className="text-text-body">{f.name}</strong> a mano: “{f.note}”
              {f.granted_by_email ? ` · ${f.granted_by_email}` : ""}
              {f.expires_at ? `. Al vencer vuelve a lo de su plan.` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {expired.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-xs text-text-muted">
          {expired.map((f) => (
            <li key={f.key}>
              <strong className="text-text-body">{f.name}</strong>: {expiredText(f, longDate)}
              {f.expired_note ? ` · “${f.expired_note}”` : ""}. Volvió a lo de su plan.
            </li>
          ))}
        </ul>
      ) : null}
      {globalOff ? (
        <p className="mt-3 text-xs text-status-warning">
          Algunas están prendidas pero el interruptor global está apagado en el servidor: la tienda no las ve todavía.
        </p>
      ) : null}
    </Card>
  );
}
