import Link from "next/link";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, listPlans, listStoreRequests } from "@/features/platform/api";
import { CreateStoreButton, DecideRequestButton } from "@/features/platform/components/StoreRequestDialogs";
import { PageTitle } from "@/features/platform/components/parts";
import { ago } from "@/features/platform/format";
import { storeRequestTitle } from "@/features/platform/storeRequests";

const VIEWS = [
  { key: "open", label: "Pendientes" },
  { key: "approved", label: "Aprobadas" },
  { key: "rejected", label: "Rechazadas" },
] as const;

const STATUS = {
  open: "bg-status-warningBg text-status-warning",
  approved: "bg-status-successBg text-status-success",
  rejected: "bg-status-dangerBg text-status-danger",
} as const;

/**
 * Solicitudes (Fase 5c, plan de sucursales §14.12.6): otro negocio, más sucursales o una
 * función. El negocio nuevo se crea aquí; lo demás se cambia en la ficha y se responde aquí.
 */
export default async function StoreRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const view = VIEWS.find((v) => v.key === params.estado)?.key ?? "open";
  const [result, me, plans] = await Promise.all([listStoreRequests(view), getPlatformMe(), listPlans()]);
  if (!result.ok) return <DataFetchError resource="las solicitudes" error={result.error.message} />;
  const permissions = me.ok ? me.data.permissions : [];
  const canCreate = permissions.includes("platform.stores.create");
  const canDecide = permissions.includes("platform.billing.manage");
  const planItems = plans.ok ? plans.data.items : [];

  return (
    <div>
      <PageTitle
        title="Solicitudes"
        description="Otro negocio, más sucursales o una función. Solo la plataforma crea negocios."
        actions={canCreate && planItems.length ? <CreateStoreButton plans={planItems} /> : null}
      />
      <nav aria-label="Estado" className="mb-4 flex gap-1 border-b border-app-border">
        {VIEWS.map((v) => (
          <Link
            key={v.key}
            href={v.key === "open" ? "/plataforma/solicitudes" : `/plataforma/solicitudes?estado=${v.key}`}
            aria-current={view === v.key ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold ${
              view === v.key ? "border-brand-700 text-text-strong" : "border-transparent text-text-muted hover:text-text-strong"
            }`}
          >
            {v.label}
            {v.key === "open" && result.data.open_count ? ` (${result.data.open_count})` : ""}
          </Link>
        ))}
      </nav>
      {result.data.items.length === 0 ? (
        <p className="text-sm text-text-muted">No hay solicitudes aquí.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.data.items.map((r) => (
            <li key={r.id} className="rounded-card border border-app-border bg-app-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-text-strong">{storeRequestTitle(r)}</p>
                  <p className="text-sm text-text-muted">
                    {r.user_email}
                    {r.store_name_from ? (
                      <>
                        {" · desde "}
                        <Link href={`/plataforma/tiendas/${r.store_id}`} className="font-semibold text-brand-700 hover:underline">
                          {r.store_name_from}
                        </Link>
                      </>
                    ) : (
                      " · alta directa"
                    )}{" "}
                    · {ago(r.created_at)}
                  </p>
                  {r.business_type || r.city ? (
                    <p className="text-sm text-text-body">{[r.business_type, r.city].filter(Boolean).join(" · ")}</p>
                  ) : null}
                  {r.note ? <p className="mt-1 text-sm text-text-body">“{r.note}”</p> : null}
                  {r.decision_note ? (
                    <p className="mt-1 text-xs text-text-muted">
                      Respuesta: {r.decision_note}
                      {r.decided_by_email ? ` · ${r.decided_by_email}` : ""}
                    </p>
                  ) : null}
                  {r.created_store_id ? (
                    <Link href={`/plataforma/tiendas/${r.created_store_id}`} className="mt-1 inline-block text-sm font-bold text-brand-700 hover:underline">
                      Ver el negocio creado
                    </Link>
                  ) : null}
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS[r.status]}`}>
                  {r.status === "open" ? "Pendiente" : r.status === "approved" ? "Aprobada" : "Rechazada"}
                </span>
              </div>
              {r.status === "open" ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.kind === "new_store" && canCreate && planItems.length ? <CreateStoreButton request={r} plans={planItems} /> : null}
                  {r.kind !== "new_store" && canDecide ? <DecideRequestButton request={r} approve /> : null}
                  {canDecide ? <DecideRequestButton request={r} approve={false} /> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
