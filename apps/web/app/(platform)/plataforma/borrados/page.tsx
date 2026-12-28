import Link from "next/link";
import { formatDateLong } from "@inventory/core/format";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { listAccountDeletions } from "@/features/account-deletion/api";
import { PlatformDeletionActions } from "@/features/account-deletion/components/PlatformDeletionActions";
import type { PlatformDeletionStatus } from "@/features/account-deletion/types";
import { getPlatformMe } from "@/features/platform/api";
import { PageTitle } from "@/features/platform/components/parts";
import { ago, storeRoleLabel } from "@/features/platform/format";

const VIEWS: { key: PlatformDeletionStatus; label: string }[] = [
  { key: "pending", label: "Pendientes" },
  { key: "completed", label: "Borradas" },
  { key: "rejected", label: "Rechazadas" },
  { key: "cancelled", label: "Canceladas" },
];

const STATUS: Record<PlatformDeletionStatus, { label: string; tone: string }> = {
  pending: { label: "Pendiente", tone: "bg-status-warningBg text-status-warning" },
  completed: { label: "Borrada", tone: "bg-status-dangerBg text-status-danger" },
  rejected: { label: "Rechazada", tone: "bg-app-surface-muted text-text-muted" },
  cancelled: { label: "Cancelada", tone: "bg-app-surface-muted text-text-muted" },
};

/**
 * Borrados (fase B2, docs/mobile/PLAN.md §8): pedidos de borrar la cuenta. Se exporta, se
 * esperan los 30 días y se borra escribiendo el correo. Solo el rol admin actúa.
 */
export default async function AccountDeletionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const view = VIEWS.find((v) => v.key === params.estado)?.key ?? "pending";
  const [result, me] = await Promise.all([listAccountDeletions(view), getPlatformMe()]);
  if (!result.ok) return <DataFetchError resource="los pedidos de borrado" error={result.error.message} />;
  const canAct = me.ok && me.data.permissions.includes("platform.accounts.delete");

  return (
    <div>
      <PageTitle
        title="Borrados"
        description="Pedidos de borrar la cuenta. 30 días para que la persona cancele; antes de borrar, exporta los datos."
      />
      <nav aria-label="Estado" className="mb-4 flex gap-1 overflow-x-auto border-b border-app-border">
        {VIEWS.map((v) => (
          <Link
            key={v.key}
            href={v.key === "pending" ? "/plataforma/borrados" : `/plataforma/borrados?estado=${v.key}`}
            aria-current={view === v.key ? "page" : undefined}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-semibold ${
              view === v.key ? "border-brand-700 text-text-strong" : "border-transparent text-text-muted hover:text-text-strong"
            }`}
          >
            {v.label}
            {v.key === "pending" && result.data.pending_count ? ` (${result.data.pending_count})` : ""}
          </Link>
        ))}
      </nav>
      {result.data.items.length === 0 ? (
        <p className="text-sm text-text-muted">No hay pedidos aquí.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.data.items.map((r) => (
            <li key={r.id} className="rounded-card border border-app-border bg-app-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-all font-bold text-text-strong">{r.user_email}</p>
                  <p className="text-sm text-text-muted">
                    Pedido {ago(r.requested_at)} desde {r.source === "app" ? "la app" : "la web"}
                    {r.status === "pending"
                      ? r.due
                        ? " · ya se puede borrar"
                        : ` · se puede borrar desde el ${formatDateLong(r.scheduled_for)}`
                      : ""}
                  </p>
                  {r.reason ? <p className="mt-1 text-sm text-text-body">“{r.reason}”</p> : null}
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>
              </div>
              {r.stores.length ? (
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {r.stores.map((s) => (
                    <li key={s.store_id}>
                      <Link href={`/plataforma/tiendas/${s.store_id}`} className="font-semibold text-brand-700 hover:underline">
                        {s.name}
                      </Link>{" "}
                      <span className="text-text-muted">· {storeRoleLabel(s.role)}</span>{" "}
                      <span className={s.deleted ? "font-semibold text-status-danger" : "text-text-muted"}>
                        · {s.deleted ? "se borra" : "solo sale"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 text-xs text-text-muted">
                {r.exported_at ? `Exportado ${ago(r.exported_at)}${r.exported_by_email ? ` por ${r.exported_by_email}` : ""}` : "Sin exportar"}
                {r.decision_note ? ` · Respuesta: ${r.decision_note}` : ""}
                {r.decided_by_email ? ` · ${r.decided_by_email}` : ""}
                {r.status === "completed" && !r.auth_deleted_at ? " · falta borrar el acceso" : ""}
              </p>
              {canAct ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <PlatformDeletionActions item={r} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
