import Link from "next/link";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { Download } from "lucide-react";
import { getPlatformMe, listPaymentRequests, listPlatformPayments, listPlatformStores } from "@/features/platform/api";
import { RecordPaymentButton } from "@/features/platform/components/RecordPaymentButton";
import { DismissRequestButton } from "@/features/platform/components/ReasonActions";
import { PageTitle, StateBadge, WhatsAppLink } from "@/features/platform/components/parts";
import {
  ago,
  currentMonth,
  dateTime,
  isStaleRequest,
  longDate,
  money,
  paymentMessage,
  STALE_REQUEST_DAYS,
  waitingDays,
} from "@/features/platform/format";
import type { PlatformStoreItem } from "@/features/platform/types";

const VIEWS = [
  { key: "open", label: "Por cobrar" },
  { key: "paid", label: "Pagadas" },
  { key: "dismissed", label: "Descartadas" },
  { key: "payments", label: "Pagos" },
] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Igual que PAYMENT_CSV_LIMIT del backend: más que eso no se exporta (nunca un CSV incompleto).
const CSV_LIMIT = 20000;
const METHOD_TEXT: Record<string, string> = { qr: "QR", transfer: "Transferencia", cash: "Efectivo", other: "Otro" };

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Por cobrar (PLAN §6.4, mockup P5): una fila por solicitud; "Registrar pago" en 3 toques. */
export default async function PaymentRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = one(params.status);
  const view = VIEWS.find((v) => v.key === raw)?.key ?? "open";
  const tabs = <Tabs view={view} />;
  if (view === "payments") {
    const month = currentMonth();
    const from = DAY.test(one(params.from) ?? "") ? one(params.from)! : month.from;
    const to = DAY.test(one(params.to) ?? "") ? one(params.to)! : month.to;
    return <PaymentsView tabs={tabs} from={from} to={to} />;
  }
  const [requests, stores, me] = await Promise.all([
    listPaymentRequests(view),
    view === "open" ? listPlatformStores({ requested: true, limit: 200 }) : null,
    getPlatformMe(),
  ]);
  if (!requests.ok) return <DataFetchError resource="las solicitudes" error={requests.error.message} />;
  const canRecord = me.ok && me.data.permissions.includes("platform.payments.record");
  // Teléfono, dueño y estado con fecha vienen de la lista de tiendas.
  const byId = new Map<string, PlatformStoreItem>((stores?.ok ? stores.data.items : []).map((s) => [s.id, s]));
  const items = requests.data.items;
  // Vienen de la más antigua a la más nueva: las atrasadas quedan arriba.
  const stale = view === "open" ? items.filter((r) => isStaleRequest(r.requested_at)).length : 0;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Por cobrar" description="Dueños que tocaron “Pagar ahora”. Al registrar el pago, la solicitud se cierra sola." />
      {tabs}

      {stale ? (
        <p className="rounded-card border border-status-dangerBorder bg-status-dangerBg p-3 text-sm text-status-danger">
          <b>
            {stale} {stale === 1 ? "solicitud espera" : "solicitudes esperan"} hace {STALE_REQUEST_DAYS} días o más.
          </b>{" "}
          No se cierran solas: registra el pago o descártala con motivo.
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">
          {view === "open" ? "Nadie está esperando. Todo cobrado." : "Nada por aquí."}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((request) => {
            const store = byId.get(request.store_id);
            const monthly = request.suggested_monthly_amount;
            const late = view === "open" && isStaleRequest(request.requested_at);
            return (
              <li
                key={request.id}
                className={`flex flex-col gap-3 rounded-card border bg-app-surface p-4 md:flex-row md:items-center ${
                  late ? "border-status-dangerBorder" : "border-app-border"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <Link href={`/plataforma/tiendas/${request.store_id}`} className="text-base font-bold text-text-strong hover:text-brand-700 hover:underline">
                    {request.store_name}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {store ? <StateBadge store={store} /> : null}
                    {late ? (
                      <span className="rounded-full bg-status-dangerBg px-2 py-0.5 text-xs font-bold text-status-danger">
                        Esperando hace {waitingDays(request.requested_at)} días
                      </span>
                    ) : null}
                    <span className="text-[13px] text-text-muted">
                      {view === "open" ? `Pidió ${ago(request.requested_at)}` : longDate(request.requested_at)} · {request.requested_by_email}
                    </span>
                  </div>
                  {request.note ? <p className="mt-1 text-[13px] text-text-body">Nota: {request.note}</p> : null}
                </div>
                <div className="text-left md:text-right">
                  <p className="text-xl font-extrabold text-text-strong">{monthly ? money(monthly) : "—"}</p>
                  <p className="text-xs text-text-muted">{monthly ? "al mes" : "sin precio"}</p>
                </div>
                {view === "open" ? (
                  <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
                    <WhatsAppLink phone={store?.phone ?? null} text={paymentMessage({ name: request.store_name, owner_name: store?.owner_name }, monthly)} />
                    {canRecord ? (
                      <RecordPaymentButton store={{ id: request.store_id, name: request.store_name, monthly_amount: monthly }} />
                    ) : null}
                    {canRecord ? <DismissRequestButton request={request} /> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Tabs({ view }: { view: string }) {
  return (
    <nav aria-label="Por cobrar" className="flex gap-1 overflow-x-auto border-b border-app-border [scrollbar-width:none]">
      {VIEWS.map((v) => (
        <Link
          key={v.key}
          href={v.key === "open" ? "/plataforma/por-cobrar" : `/plataforma/por-cobrar?status=${v.key}`}
          aria-current={view === v.key ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${
            view === v.key ? "border-brand-700 text-text-strong" : "border-transparent text-text-muted hover:text-text-strong"
          }`}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}

/** Todos los pagos del periodo con su total, y CSV para contabilidad (PLAN §6.4). */
async function PaymentsView({ tabs, from, to }: { tabs: React.ReactNode; from: string; to: string }) {
  const result = await listPlatformPayments({ from, to });
  const csv = `/api/platform/payments?${new URLSearchParams({ from, to, format: "csv" })}`;
  const tooBigForCsv = result.ok && result.data.confirmed_count + result.data.voided_count > CSV_LIMIT;
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Por cobrar" description="Pagos registrados de todas las tiendas. Fechas de Bolivia." />
      {tabs}
      <form className="flex flex-wrap items-end gap-3" action="/plataforma/por-cobrar">
        <input type="hidden" name="status" value="payments" />
        <label className="flex flex-col gap-1 text-xs font-semibold text-text-muted">
          Desde
          <input type="date" name="from" defaultValue={from} className="h-11 rounded-control border border-app-border bg-app-surface px-3 text-sm text-text-strong" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-text-muted">
          Hasta
          <input type="date" name="to" defaultValue={to} className="h-11 rounded-control border border-app-border bg-app-surface px-3 text-sm text-text-strong" />
        </label>
        <button type="submit" className="h-11 rounded-control border border-app-border bg-app-surface px-4 text-sm font-semibold text-text-strong hover:bg-app-surface-muted">
          Ver
        </button>
        {tooBigForCsv ? (
          <span className="inline-flex h-11 items-center text-sm text-text-muted">
            Más de {CSV_LIMIT.toLocaleString("es-BO")} pagos: elige un periodo más corto para exportar
          </span>
        ) : (
          <a
            href={csv}
            download
            className="inline-flex h-11 items-center gap-2 rounded-control bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Exportar CSV
          </a>
        )}
      </form>

      {!result.ok ? (
        <DataFetchError resource="los pagos" error={result.error.message} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:max-w-xl">
            <div className="rounded-card border border-app-border bg-app-surface p-4">
              <p className="text-xs font-semibold text-text-muted">Cobrado en el periodo</p>
              <p className="text-2xl font-extrabold text-text-strong">{money(result.data.total_amount)}</p>
            </div>
            <div className="rounded-card border border-app-border bg-app-surface p-4">
              <p className="text-xs font-semibold text-text-muted">Pagos</p>
              <p className="text-2xl font-extrabold text-text-strong">{result.data.confirmed_count}</p>
              {result.data.voided_count ? (
                <p className="text-xs text-text-muted">
                  + {result.data.voided_count} {result.data.voided_count === 1 ? "anulado" : "anulados"} (no suman)
                </p>
              ) : null}
            </div>
          </div>

          {result.data.truncated ? (
            <p className="rounded-card border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
              Se muestran los {result.data.items.length} pagos más recientes. Los totales son de todo el periodo; para verlos
              todos, exporta el CSV o elige menos días.
            </p>
          ) : null}
          {result.data.items.length === 0 ? (
            <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">
              Ningún pago en estas fechas.
            </p>
          ) : (
            <ul className="overflow-hidden rounded-card border border-app-border bg-app-surface">
              {result.data.items.map((p) => {
                const voided = p.status === "voided";
                return (
                  <li key={p.id} className="flex items-center gap-3 border-t border-[#F2F4F7] px-4 py-3 first:border-t-0">
                    <div className="min-w-0 flex-1">
                      <Link href={`/plataforma/tiendas/${p.store_id}?tab=pagos`} className="font-bold text-text-strong hover:text-brand-700 hover:underline">
                        {p.store_name}
                      </Link>
                      <p className="truncate text-xs text-text-muted">
                        {dateTime(p.paid_at)} · {p.months} {p.months === 1 ? "mes" : "meses"}
                        {p.method ? ` · ${METHOD_TEXT[p.method] ?? p.method}` : ""} · {p.reference}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className={`font-extrabold ${voided ? "text-text-muted line-through" : "text-text-strong"}`}>{money(p.amount)}</p>
                      {voided ? <p className="text-xs font-semibold text-status-danger">Anulado</p> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
