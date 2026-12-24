import Link from "next/link";
import { notFound } from "next/navigation";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getAuditActors, getPlatformAudit, getPlatformMe, getPlatformStore, listFeatures } from "@/features/platform/api";
import { auditHref, parseAuditFilters } from "@/features/platform/auditFilters";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { ACTION_FILTERS, actionLabel, changeSummary, dateTime, deviceLabel, featureNames } from "@/features/platform/format";

const LIMIT = 50;
const field = "h-11 rounded-control border border-app-border bg-app-surface px-3 text-sm text-text-strong";

/** Registro (PLAN §6.8, mockup P7): toda acción del personal, con antes/después y motivo. Solo lectura. */
export default async function PlatformAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getPlatformMe();
  if (!me.ok || !me.data.permissions.includes("platform.audit.read")) notFound();
  const raw = await searchParams;
  const filters = parseAuditFilters(raw);
  const offset = Math.max(Number(Array.isArray(raw.offset) ? raw.offset[0] : raw.offset) || 0, 0);
  const [result, actors, store, catalog] = await Promise.all([
    getPlatformAudit({ ...filters, limit: LIMIT + 1, offset }),
    getAuditActors(),
    filters.store_id ? getPlatformStore(filters.store_id) : null,
    listFeatures(),
  ]);
  const names = featureNames(catalog.ok ? catalog.data.items : []);
  if (!result.ok) return <DataFetchError resource="el registro" error={result.error.message} />;
  const items = result.data.items.slice(0, LIMIT);
  const more = result.data.items.length > LIMIT;
  const filtered = Object.keys(filters).length > 0;
  const withoutStore = { ...filters, store_id: undefined };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Registro" description="Lo que hizo el personal de la plataforma. No se puede editar ni borrar." />

      <form action="/plataforma/registro" className="flex flex-wrap items-end gap-3">
        {filters.store_id ? <input type="hidden" name="store_id" value={filters.store_id} /> : null}
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs font-semibold text-text-muted sm:flex-none">
          Persona
          <select name="actor_id" defaultValue={filters.actor_id ?? ""} className={field}>
            <option value="">Todas</option>
            {(actors.ok ? actors.data : []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs font-semibold text-text-muted sm:flex-none">
          Tipo
          <select name="action" defaultValue={filters.action ?? ""} className={field}>
            <option value="">Todos</option>
            {ACTION_FILTERS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-text-muted">
          Desde
          <input type="date" name="from" defaultValue={filters.from} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-text-muted">
          Hasta
          <input type="date" name="to" defaultValue={filters.to} className={field} />
        </label>
        <button type="submit" className={`${field} font-semibold hover:bg-app-surface-muted`}>
          Filtrar
        </button>
        {filtered ? (
          <Link href="/plataforma/registro" className="inline-flex h-11 items-center px-2 text-sm font-semibold text-brand-700 hover:underline">
            Limpiar
          </Link>
        ) : null}
      </form>

      {filters.store_id ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-text-body">
          Tienda: <strong>{store?.ok ? store.data.name : "—"}</strong>
          <Link
            href={auditHref(withoutStore)}
            className="rounded-full border border-app-border px-2 py-0.5 text-xs font-semibold text-text-muted hover:bg-app-surface-muted"
          >
            Quitar filtro ✕
          </Link>
        </p>
      ) : null}

      <Card>
        {items.length ? (
          <ul className="flex flex-col">
            {items.map((entry, index) => {
              const summary = changeSummary(entry.before, entry.after, names);
              return (
                <li key={entry.id} className={`py-3 ${index ? "border-t border-[#F2F4F7]" : ""}`}>
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-semibold text-text-strong">{actionLabel(entry.action)}</span>
                    {entry.store_id ? (
                      <>
                        <Link href={`/plataforma/tiendas/${entry.store_id}`} className="font-semibold text-brand-700 hover:underline">
                          {entry.store_name ?? "Ver tienda"}
                        </Link>
                        {filters.store_id !== entry.store_id ? (
                          <Link href={auditHref({ ...filters, store_id: entry.store_id })} className="text-xs text-text-muted hover:underline">
                            Solo esta tienda
                          </Link>
                        ) : null}
                      </>
                    ) : null}
                  </p>
                  {summary ? <p className="text-xs text-text-body">{summary}</p> : null}
                  {entry.reason ? <p className="text-xs text-text-body">“{entry.reason}”</p> : null}
                  <p className="text-xs text-text-muted">
                    {entry.actor_email} · {dateTime(entry.created_at)}
                    {entry.ip || entry.user_agent ? (
                      <span title={entry.user_agent ?? undefined}>
                        {" · "}
                        {[deviceLabel(entry.user_agent), entry.ip].filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">{filtered ? "Nada con esos filtros." : "Todavía no hay acciones."}</p>
        )}
      </Card>
      {offset > 0 || more ? (
        <div className="flex justify-between">
          {offset > 0 ? (
            <Link className="text-sm font-bold text-brand-700" href={auditHref(filters, Math.max(offset - LIMIT, 0))}>
              ‹ Más recientes
            </Link>
          ) : (
            <span />
          )}
          {more ? (
            <Link className="text-sm font-bold text-brand-700" href={auditHref(filters, offset + LIMIT)}>
              Más antiguas ›
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
