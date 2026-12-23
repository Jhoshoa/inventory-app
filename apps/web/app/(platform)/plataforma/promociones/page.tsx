import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, listPlans, listPlatformStores, listPromotions } from "@/features/platform/api";
import { CreatePromotionButton } from "@/features/platform/components/CreatePromotionDialog";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { EndPromotionButton } from "@/features/platform/components/ReasonActions";
import { longDate, money } from "@/features/platform/format";
import type { Promotion } from "@/features/platform/types";

const STATUS: Record<Promotion["status"], { text: string; className: string }> = {
  active: { text: "Vigente", className: "bg-status-successBg text-status-success" },
  scheduled: { text: "Programada", className: "bg-brand-50 text-brand-700" },
  ended: { text: "Terminada", className: "bg-app-surface-muted text-text-muted" },
};

/**
 * Promociones (Planes v2 §3.4): precio rebajado con inicio y fin. El precio especial de una
 * tienda gana siempre; entre promociones que coinciden, la más barata.
 */
export default async function PromotionsPage() {
  const [promotions, me, plans, stores] = await Promise.all([
    listPromotions(),
    getPlatformMe(),
    listPlans(),
    listPlatformStores({ limit: 200 }),
  ]);
  if (!promotions.ok) return <DataFetchError resource="las promociones" error={promotions.error.message} />;
  const canEdit = me.ok && me.data.permissions.includes("platform.plans.manage");
  const planOptions = plans.ok
    ? plans.data.items.filter((p) => !p.retired_at).map((p) => ({ code: p.code, name: p.name, monthly_price: p.monthly_price }))
    : [];
  const storeOptions = stores.ok
    ? stores.data.items
        .filter((s) => s.state !== "archived")
        .map((s) => ({ id: s.id, name: s.name, plan_code: s.plan_code, custom_price: s.custom_price, billing_exempt: s.billing_exempt }))
    : [];
  const items = promotions.data.items;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title="Promociones"
        description="Precio rebajado por un tiempo, para todo un plan o tiendas elegidas. Termina sola en su fecha. El precio especial de una tienda gana siempre; si coinciden dos promociones, gana la más barata."
        actions={canEdit ? <CreatePromotionButton plans={planOptions} stores={storeOptions} /> : null}
      />
      {items.length === 0 ? (
        <Card>
          <p className="text-sm text-text-muted">Todavía no hay promociones.</p>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((p) => (
            <Card key={p.id} className={p.status === "ended" ? "opacity-70" : ""}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 text-lg font-extrabold text-text-strong">
                    {p.name}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS[p.status].className}`}>{STATUS[p.status].text}</span>
                  </h2>
                  <p className="mt-0.5 text-sm text-text-muted">
                    {p.for_stores ? `${p.store_names.length} tiendas de ${p.plan_name}` : `Todo el plan ${p.plan_name}`}
                  </p>
                </div>
                {canEdit && p.status !== "ended" ? <EndPromotionButton promotion={p} /> : null}
              </div>
              <p className="mt-3 text-3xl font-extrabold tracking-tight text-text-strong">
                {money(p.monthly_price)}
                <span className="text-base font-semibold text-text-muted"> /mes</span>
                {p.plan_price ? <span className="ml-2 text-base font-semibold text-text-muted line-through">{money(p.plan_price)}</span> : null}
              </p>
              <p className="mt-2 text-sm text-text-body">
                Del {longDate(p.starts_at)} al {longDate(p.ends_at)}
                {p.status === "active" ? ` · ${p.paying_stores} ${p.paying_stores === 1 ? "tienda la paga" : "tiendas la pagan"}` : ""}
              </p>
              {p.for_stores && p.store_names.length ? (
                <p className="mt-1 text-sm text-text-body">
                  {p.store_names.slice(0, 5).join(", ")}
                  {p.store_names.length > 5 ? ` y ${p.store_names.length - 5} más` : ""}
                </p>
              ) : null}
              <p className="mt-2 text-xs text-text-muted">
                {p.reason} · {p.created_by_email}
              </p>
              {p.ended_at ? (
                <p className="mt-1 text-xs text-text-muted">
                  Terminada el {longDate(p.ended_at)}
                  {p.ended_by_email ? ` por ${p.ended_by_email}` : ""}
                  {p.end_reason ? ` · ${p.end_reason}` : ""}
                </p>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
