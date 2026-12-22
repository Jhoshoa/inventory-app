import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Mail } from "lucide-react";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, getPlatformStore, getStoreHistory, listPlans, listStorePayments } from "@/features/platform/api";
import { StorePlanButton } from "@/features/platform/components/StorePlanDialog";
import { RecordPaymentButton } from "@/features/platform/components/RecordPaymentButton";
import {
  BlockStoreButton,
  ExtendGraceButton,
  UnblockStoreButton,
  VoidPaymentButton,
} from "@/features/platform/components/ReasonActions";
import { Card, StateBadge, WhatsAppLink, storeHref } from "@/features/platform/components/parts";
import {
  ago,
  changeSummary,
  dateTime,
  historyReason,
  longDate,
  methodLabel,
  money,
  monthsLabel,
  paymentMessage,
  priceLabel,
} from "@/features/platform/format";
import type { PlatformPermission, PlatformStoreDetail } from "@/features/platform/types";

const TABS = [
  { key: "resumen", label: "Resumen" },
  { key: "pagos", label: "Pagos" },
  { key: "plan", label: "Plan" },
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
      {tab === "plan" ? <PlanTab store={s} canEdit={can("platform.billing.manage")} /> : null}
      {tab === "historial" ? <History storeId={s.id} /> : null}
    </div>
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

      {showGrace || blockable ? (
        <section aria-label="Zona de cuidado" className="rounded-card border border-status-dangerBorder bg-app-surface p-4 lg:col-span-2">
          <h2 className="text-base font-bold text-status-danger">Zona de cuidado</h2>
          <p className="mt-1 text-sm text-text-muted">Cada acción pide un motivo y queda en el registro.</p>
          <div className="mt-3 flex flex-wrap gap-2">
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

async function History({ storeId }: { storeId: string }) {
  const result = await getStoreHistory(storeId);
  if (!result.ok) return <DataFetchError resource="el historial" error={result.error.message} />;
  const items = result.data.items;
  if (!items.length) return <Card><p className="text-sm text-text-muted">Sin cambios de cobro todavía.</p></Card>;
  return (
    <Card>
      <ul className="flex flex-col">
        {items.map((entry, index) => {
          const reason = historyReason(entry.reason);
          const summary = changeSummary(entry.old_values, entry.new_values);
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
        <Row label="Sin cobro">{s.billing_exempt ? `Sí${s.billing_exempt_reason ? ` · ${s.billing_exempt_reason}` : ""}` : "No"}</Row>
        <Row label="Paga al mes">{s.billing_exempt ? "Nada" : s.monthly_amount ? money(s.monthly_amount) : "—"}</Row>
      </dl>
      <p className="mt-3 text-xs text-text-muted">
        El precio especial reemplaza el del plan. Es lo que se llena al registrar un pago y lo que suma el ingreso mensual.
      </p>
    </Card>
  );
}
