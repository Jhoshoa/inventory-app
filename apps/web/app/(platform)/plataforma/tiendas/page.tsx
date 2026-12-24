import Link from "next/link";
import { ChevronRight, Download } from "lucide-react";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { Pagination } from "@/components/ui/Pagination";
import { listFeatures, listPlatformStores } from "@/features/platform/api";
import { StoreFilters } from "@/features/platform/components/StoreFilters";
import { PageTitle, StateBadge, storeHref } from "@/features/platform/components/parts";
import { ago, money, planLabel, shortDate } from "@/features/platform/format";
import type { PlatformStoreItem } from "@/features/platform/types";

const LIMIT = 50;
const STATES = new Set(["blocked", "archived", "exempt", "read_only", "grace", "trial", "due_soon", "active"]);

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Tiendas (PLAN §6.2, mockup P3): tabla en PC, tarjetas en el celular. */
export default async function PlatformStoresPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const q = one(raw.q)?.slice(0, 100) ?? "";
  const stateParam = one(raw.state) ?? "";
  const state = STATES.has(stateParam) ? stateParam : undefined;
  const requested = one(raw.requested) === "true";
  const offset = Math.max(Number(one(raw.offset)) || 0, 0);
  const plan = /^[a-z_]{1,40}$/.test(one(raw.plan) ?? "") ? one(raw.plan) : undefined;
  // La clave se valida por forma (como el plan); los nombres vienen del catálogo (Fase 5e).
  const feature = /^[a-z_]{1,40}$/.test(one(raw.feature) ?? "") ? one(raw.feature) : undefined;
  const inactive = one(raw.inactive) === "true";

  const [result, catalog] = await Promise.all([
    listPlatformStores({ q, state, requested, plan, feature, inactive, limit: LIMIT, offset }),
    listFeatures(),
  ]);
  const features = catalog.ok ? catalog.data.items.map((f) => ({ key: f.key, name: f.name })) : [];
  if (!result.ok) return <DataFetchError resource="las tiendas" error={result.error.message} />;
  const { items, total, counts } = result.data;

  const search = new URLSearchParams();
  if (q) search.set("q", q);
  if (state) search.set("state", state);
  if (requested) search.set("requested", "true");
  if (plan) search.set("plan", plan);
  if (feature) search.set("feature", feature);
  if (inactive) search.set("inactive", "true");
  const withoutPlan = new URLSearchParams(search);
  withoutPlan.delete("plan");
  // El CSV lleva todas las tiendas del filtro (sin paginar), para contabilidad.
  const csv = new URLSearchParams(search);
  csv.set("format", "csv");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title="Tiendas" description={`${total} ${total === 1 ? "tienda" : "tiendas"}`} />
        {total ? (
          <a
            href={`/api/platform/stores?${csv}`}
            download
            className="inline-flex h-10 items-center gap-2 rounded-control border border-app-border bg-app-surface px-3 text-sm font-semibold text-text-body hover:bg-app-surface-muted"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Exportar CSV
          </a>
        ) : null}
      </div>
      <StoreFilters counts={counts} features={features} />
      {plan ? (
        <p className="flex items-center gap-2 text-sm text-text-body">
          Plan: <strong>{items[0]?.plan_name ?? planLabel(plan)}</strong>
          <Link
            href={`/plataforma/tiendas${withoutPlan.size ? `?${withoutPlan}` : ""}`}
            className="rounded-full border border-app-border px-2 py-0.5 text-xs font-semibold text-text-muted hover:bg-app-surface-muted"
          >
            Quitar filtro ✕
          </Link>
        </p>
      ) : null}

      {items.length === 0 ? (
        <p className="rounded-card border border-app-border bg-app-surface p-6 text-center text-sm text-text-muted">
          Ninguna tienda con esa búsqueda.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-2 md:hidden">
            {items.map((store) => (
              <li key={store.id}>
                <StoreCard store={store} />
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-card border border-app-border bg-app-surface md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-app-border bg-app-surface-muted text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                <tr>
                  <th className="px-4 py-3">Negocio</th>
                  <th className="px-4 py-3">Dueño</th>
                  <th className="px-4 py-3">Precio</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Último pago</th>
                  <th className="px-4 py-3">Última venta</th>
                </tr>
              </thead>
              <tbody>
                {items.map((store) => (
                  <tr key={store.id} className="border-t border-[#F2F4F7] first:border-t-0 hover:bg-app-surface-muted">
                    <td className="px-4 py-3">
                      <Link href={storeHref(store)} className="font-bold text-text-strong hover:text-brand-700 hover:underline">
                        {store.name}
                      </Link>
                      {store.open_request_at ? (
                        <span className="ml-2 rounded-full bg-status-dangerBg px-2 py-0.5 text-[11px] font-bold text-status-danger">
                          Pidió pagar
                        </span>
                      ) : null}
                    </td>
                    <td className="max-w-[220px] px-4 py-3">
                      <span className="block truncate text-text-body">{store.owner_name ?? "—"}</span>
                      <span className="block truncate text-xs text-text-muted">{store.owner_email ?? ""}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-text-body">
                      {store.billing_exempt ? "Sin cobro" : store.monthly_amount ? `${money(store.monthly_amount)}/mes` : "—"}
                      {store.custom_price && !store.billing_exempt ? (
                        <span className="block text-xs text-text-muted">Precio especial</span>
                      ) : store.plan_code !== "standard" && store.plan_name ? (
                        <span className="block text-xs text-text-muted">{store.plan_name}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <StateBadge store={store} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-text-body">
                      {store.last_payment ? `${shortDate(store.last_payment.paid_at)} · ${money(store.last_payment.amount)}` : "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-text-muted">{ago(store.last_sale_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > LIMIT ? <Pagination basePath="/plataforma/tiendas" searchParams={search} total={total} limit={LIMIT} offset={offset} /> : null}
        </>
      )}
    </div>
  );
}

function StoreCard({ store }: { store: PlatformStoreItem }) {
  return (
    <Link
      href={storeHref(store)}
      className="flex min-h-[64px] items-center gap-3 rounded-[14px] border border-app-border bg-app-surface p-3 hover:bg-app-surface-muted"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] font-bold text-text-strong">{store.name}</span>
          {store.open_request_at ? <span className="h-2 w-2 shrink-0 rounded-full bg-status-danger" aria-label="Pidió pagar" /> : null}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <StateBadge store={store} />
          <span className="truncate text-xs text-text-muted">
            {store.billing_exempt ? "" : store.monthly_amount ? `${money(store.monthly_amount)}/mes` : ""}
          </span>
        </span>
      </span>
      <ChevronRight className="h-[18px] w-[18px] shrink-0 text-text-disabled" aria-hidden="true" />
    </Link>
  );
}
