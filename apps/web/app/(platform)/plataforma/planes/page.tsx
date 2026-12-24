import Link from "next/link";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, listFeatures, listPlans } from "@/features/platform/api";
import { CreatePlanButton } from "@/features/platform/components/CreatePlanDialog";
import { EditPlanButton } from "@/features/platform/components/EditPlanDialog";
import { RetirePlanButton } from "@/features/platform/components/ReasonActions";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { FEATURE_NAMES, longDate, money } from "@/features/platform/format";

/** Planes y precios (PLAN §6.6, mockup P6 C). */
export default async function PlansPage() {
  const [plans, me, features] = await Promise.all([listPlans(), getPlatformMe(), listFeatures()]);
  if (!plans.ok) return <DataFetchError resource="los planes" error={plans.error.message} />;
  const canEdit = me.ok && me.data.permissions.includes("platform.plans.manage");
  const catalog = features.ok ? features.data.items.map((f) => ({ key: f.key, name: f.name })) : [];
  const nameOf = (key: string) => catalog.find((f) => f.key === key)?.name ?? FEATURE_NAMES[key] ?? key;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title="Planes y precios"
        description="Cambiar un precio no toca lo ya cobrado: aplica desde el próximo pago. Las tiendas con precio especial lo conservan."
        actions={canEdit ? <CreatePlanButton plans={plans.data.items} catalog={catalog} /> : null}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {plans.data.items.map((plan) => (
          <Card key={plan.code} className={plan.retired_at ? "opacity-70" : ""}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-lg font-extrabold text-text-strong">
                  {plan.name}
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      plan.is_public ? "bg-status-successBg text-status-success" : "bg-app-surface-muted text-text-muted"
                    }`}
                  >
                    {plan.retired_at ? "Retirado" : plan.is_public ? "A la venta" : "No a la venta"}
                  </span>
                </h2>
                {plan.description ? <p className="mt-0.5 text-sm text-text-muted">{plan.description}</p> : null}
              </div>
              {canEdit && !plan.retired_at ? (
                <div className="flex shrink-0 gap-2">
                  <RetirePlanButton plan={plan} />
                  <EditPlanButton plan={plan} catalog={catalog} />
                </div>
              ) : null}
            </div>
            <p className="mt-3 text-3xl font-extrabold tracking-tight text-text-strong">
              {money(plan.monthly_price)}
              <span className="text-base font-semibold text-text-muted"> /mes</span>
            </p>
            {plan.extra_branch_price ? (
              <p className="text-sm text-text-body">+ {money(plan.extra_branch_price)} por sucursal extra</p>
            ) : null}
            {plan.features.includes("multi_branch") ? (
              <p className="text-sm text-text-muted">
                {(plan.branches_included ?? 1) === 1 ? "Incluye la Principal" : `Incluye ${plan.branches_included} sucursales`} ·{" "}
                {plan.branches_max ? `hasta ${plan.branches_max} activas` : "sin tope de sucursales"}
              </p>
            ) : null}
            <p className="mt-3 text-sm text-text-body">
              <span className="font-semibold text-text-strong">Incluye: </span>
              {plan.features.length ? (
                <Link href="/plataforma/funciones" className="hover:underline">
                  {plan.features.map(nameOf).join(", ")}
                </Link>
              ) : (
                "lo de hoy, sin funciones extra"
              )}
            </p>
            <p className="mt-1 text-sm text-text-body">
              <Link href={`/plataforma/tiendas?plan=${plan.code}`} className="font-bold text-brand-700 hover:underline">
                {plan.stores} {plan.stores === 1 ? "tienda" : "tiendas"}
              </Link>
              {plan.custom_price_stores ? ` · ${plan.custom_price_stores} con precio especial` : ""}
            </p>
            {plan.history.length > 1 ? (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-text-muted">Precios anteriores</summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {plan.history.slice(1).map((old) => (
                    <li key={old.effective_from} className="text-text-body">
                      {money(old.monthly_price)} desde {longDate(old.effective_from)}
                      {old.created_by_email && old.created_by_email !== "system" ? ` · ${old.created_by_email}` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <p className="mt-2 text-xs text-text-muted">
              {plan.retired_at ? `Retirado el ${longDate(plan.retired_at)}` : `Vigente desde ${longDate(plan.effective_from)}`}
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}
