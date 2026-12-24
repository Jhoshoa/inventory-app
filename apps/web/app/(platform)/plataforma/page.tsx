import Link from "next/link";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformOverview } from "@/features/platform/api";
import { Card, PageTitle, Stat, TodoRow } from "@/features/platform/components/parts";
import { actionLabel, ago, money, shortDate, trialConversion } from "@/features/platform/format";

const MONTH = new Intl.DateTimeFormat("es-BO", { month: "long", timeZone: "America/La_Paz" });

/** Resumen (PLAN §6.1, mockup P2): lo que espera una acción arriba, después los números. */
export default async function PlatformHomePage() {
  const result = await getPlatformOverview();
  if (!result.ok) return <DataFetchError resource="el resumen" error={result.error.message} />;
  const data = result.data;
  const c = (key: string) => data.counts[key] ?? 0;
  const todo = [
    data.open_requests ? (
      <TodoRow key="req" href="/plataforma/por-cobrar" tone="danger">
        <b className="text-text-strong">
          {data.open_requests} {data.open_requests === 1 ? "pidió" : "pidieron"} pagar
        </b>
        {data.oldest_request_at ? ` · el más antiguo ${ago(data.oldest_request_at)}` : ""}
        {data.stale_requests ? (
          <b className="text-status-danger">
            {" "}
            · {data.stale_requests} hace 7 días o más
          </b>
        ) : null}
      </TodoRow>
    ) : null,
    data.open_store_requests ? (
      <TodoRow key="store-req" href="/plataforma/solicitudes" tone="warning">
        <b className="text-text-strong">
          {data.open_store_requests} {data.open_store_requests === 1 ? "solicitud" : "solicitudes"} de negocio, sucursales o funciones
        </b>
      </TodoRow>
    ) : null,
    data.due_soon.length ? (
      <TodoRow key="due" href="/plataforma/tiendas?state=due_soon" tone="warning">
        <b className="text-text-strong">
          {data.due_soon.length} {data.due_soon.length === 1 ? "vence" : "vencen"} en 7 días
        </b>
        {` · ${data.due_soon.slice(0, 2).map((s) => `${s.name} ${shortDate(s.date)}`).join(", ")}`}
      </TodoRow>
    ) : null,
    data.archiving_soon.length ? (
      <TodoRow key="arch" href="/plataforma/tiendas?state=read_only" tone="info">
        <b className="text-text-strong">
          {data.archiving_soon.length} en consulta se {data.archiving_soon.length === 1 ? "archiva" : "archivan"} pronto
        </b>
        {` · ${data.archiving_soon.slice(0, 2).map((s) => `${s.name} ${shortDate(s.date)}`).join(", ")}`}
      </TodoRow>
    ) : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-5">
      <PageTitle title="Resumen" />

      <section aria-label="Para hacer" className="flex flex-col gap-2">
        {todo.length ? todo : <p className="rounded-card border border-app-border bg-app-surface p-4 text-sm text-text-muted">Nada pendiente. Todo al día.</p>}
      </section>

      <section aria-label="Tiendas por estado" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Al día" value={c("active") + c("due_soon")} href="/plataforma/tiendas?state=active" />
        <Stat label="Prueba" value={c("trial")} href="/plataforma/tiendas?state=trial" />
        <Stat label="En gracia" value={c("grace")} href="/plataforma/tiendas?state=grace" />
        <Stat label="En consulta" value={c("read_only")} href="/plataforma/tiendas?state=read_only" />
        <Stat label="Sin cobro" value={c("exempt")} href="/plataforma/tiendas?state=exempt" />
        <Stat label="Archivadas" value={c("archived")} href="/plataforma/tiendas?state=archived" />
      </section>

      <section aria-label="Ingresos" className="grid gap-3 md:grid-cols-3">
        <Stat
          label="Ingreso mensual esperado"
          value={money(data.expected_monthly)}
          hint={`${data.paying_stores} ${data.paying_stores === 1 ? "tienda paga" : "tiendas pagan"} · sin pruebas ni sin cobro`}
        />
        <Stat
          label={`Cobrado en ${MONTH.format(new Date())}`}
          value={money(data.collected_month)}
          hint={`${data.collected_month_count} ${data.collected_month_count === 1 ? "pago" : "pagos"}`}
        />
        <Stat
          label="Pruebas que pasaron a pago"
          value={trialConversion(data.trials_converted_30d, data.trials_ended_30d)}
          hint="Últimos 30 días"
        />
      </section>

      <Card title="Actividad reciente" action={<Link href="/plataforma/registro" className="text-sm font-bold text-brand-700">Ver registro</Link>}>
        {data.recent.length ? (
          <ul className="flex flex-col">
            {data.recent.map((entry, index) => (
              <li key={`${entry.created_at}-${index}`} className={`flex flex-wrap items-baseline gap-x-2 py-2.5 text-sm ${index ? "border-t border-[#F2F4F7]" : ""}`}>
                <span className="font-semibold text-text-strong">{actionLabel(entry.action)}</span>
                {entry.store_id && entry.store_name ? (
                  <Link href={`/plataforma/tiendas/${entry.store_id}`} className="font-semibold text-brand-700 hover:underline">
                    {entry.store_name}
                  </Link>
                ) : null}
                <span className="text-text-muted">
                  · {entry.actor_email} · {ago(entry.created_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">Todavía no hay acciones del personal.</p>
        )}
      </Card>
    </div>
  );
}
