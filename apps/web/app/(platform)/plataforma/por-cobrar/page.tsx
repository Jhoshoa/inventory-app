import Link from "next/link";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, listPaymentRequests, listPlatformStores } from "@/features/platform/api";
import { RecordPaymentButton } from "@/features/platform/components/RecordPaymentButton";
import { DismissRequestButton } from "@/features/platform/components/ReasonActions";
import { PageTitle, StateBadge, WhatsAppLink } from "@/features/platform/components/parts";
import { ago, longDate, money, paymentMessage } from "@/features/platform/format";
import type { PlatformStoreItem } from "@/features/platform/types";

const VIEWS = [
  { key: "open", label: "Por cobrar" },
  { key: "paid", label: "Pagadas" },
  { key: "dismissed", label: "Descartadas" },
] as const;

/** Por cobrar (PLAN §6.4, mockup P5): una fila por solicitud; "Registrar pago" en 3 toques. */
export default async function PaymentRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams).status;
  const view = VIEWS.find((v) => v.key === raw)?.key ?? "open";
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

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Por cobrar" description="Dueños que tocaron “Pagar ahora”. Al registrar el pago, la solicitud se cierra sola." />
      <nav aria-label="Solicitudes" className="flex gap-1 border-b border-app-border">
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

      {items.length === 0 ? (
        <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">
          {view === "open" ? "Nadie está esperando. Todo cobrado." : "Nada por aquí."}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((request) => {
            const store = byId.get(request.store_id);
            const monthly = request.suggested_monthly_amount;
            return (
              <li key={request.id} className="flex flex-col gap-3 rounded-card border border-app-border bg-app-surface p-4 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <Link href={`/plataforma/tiendas/${request.store_id}`} className="text-base font-bold text-text-strong hover:text-brand-700 hover:underline">
                    {request.store_name}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {store ? <StateBadge store={store} /> : null}
                    <span className="text-[13px] text-text-muted">
                      {view === "open" ? `Pidió ${ago(request.requested_at)}` : longDate(request.requested_at)} · {request.requested_by_email}
                    </span>
                  </div>
                  {request.note ? <p className="mt-1 text-[13px] text-text-body">Nota: {request.note}</p> : null}
                </div>
                <div className="text-left md:text-right">
                  <p className="text-xl font-extrabold text-text-strong">{monthly ? money(monthly) : "—"}</p>
                  <p className="text-xs text-text-muted">{monthly ? "al mes (último pago)" : "sin pagos anteriores"}</p>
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
