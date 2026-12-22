import Link from "next/link";
import { notFound } from "next/navigation";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformAudit, getPlatformMe } from "@/features/platform/api";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { actionLabel, changeSummary, longDate } from "@/features/platform/format";

const LIMIT = 50;

/** Registro (PLAN §6.8, mockup P7): toda acción del personal, con antes/después y motivo. Solo lectura. */
export default async function PlatformAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getPlatformMe();
  if (!me.ok || !me.data.permissions.includes("platform.audit.read")) notFound();
  const raw = await searchParams;
  const offset = Math.max(Number(Array.isArray(raw.offset) ? raw.offset[0] : raw.offset) || 0, 0);
  const result = await getPlatformAudit({ limit: LIMIT + 1, offset });
  if (!result.ok) return <DataFetchError resource="el registro" error={result.error.message} />;
  const items = result.data.items.slice(0, LIMIT);
  const more = result.data.items.length > LIMIT;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Registro" description="Lo que hizo el personal de la plataforma. No se puede editar ni borrar." />
      <Card>
        {items.length ? (
          <ul className="flex flex-col">
            {items.map((entry, index) => {
              const summary = changeSummary(entry.before, entry.after);
              return (
                <li key={entry.id} className={`py-3 ${index ? "border-t border-[#F2F4F7]" : ""}`}>
                  <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-semibold text-text-strong">{actionLabel(entry.action)}</span>
                    {entry.store_id ? (
                      <Link href={`/plataforma/tiendas/${entry.store_id}`} className="font-semibold text-brand-700 hover:underline">
                        Ver tienda
                      </Link>
                    ) : null}
                  </p>
                  {summary ? <p className="text-xs text-text-body">{summary}</p> : null}
                  {entry.reason ? <p className="text-xs text-text-body">“{entry.reason}”</p> : null}
                  <p className="text-xs text-text-muted">
                    {entry.actor_email} · {longDate(entry.created_at)}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">Todavía no hay acciones.</p>
        )}
      </Card>
      {offset > 0 || more ? (
        <div className="flex justify-between">
          {offset > 0 ? (
            <Link className="text-sm font-bold text-brand-700" href={`/plataforma/registro?offset=${Math.max(offset - LIMIT, 0)}`}>
              ‹ Más recientes
            </Link>
          ) : <span />}
          {more ? (
            <Link className="text-sm font-bold text-brand-700" href={`/plataforma/registro?offset=${offset + LIMIT}`}>
              Más antiguas ›
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
