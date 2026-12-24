import { formatCurrency } from "@/lib/format/currency";
import type { MyStores } from "../api/billing";
import { SettingsCard } from "./SettingsField";

const STATUS: Record<string, string> = { trial: "Prueba", active: "Activo", past_due: "Por pagar", expired: "Vencido" };

function day(value: string | null): string | null {
  return value ? new Date(value).toLocaleDateString("es-BO", { timeZone: "America/La_Paz" }) : null;
}

/** "Mi cuenta" (Fase 5c): con 2 o más negocios, cada uno con su plan, su próximo cobro y su saldo. */
export function MyStoresCard({ data }: { data: MyStores }) {
  if (data.stores.length < 2) return null;
  return (
    <SettingsCard title="Tus negocios" description="Cada negocio tiene su propio plan y se cobra por separado.">
      <ul className="-my-2 divide-y divide-app-border text-sm">
        {data.stores.map((s) => {
          const balance = Number(s.balance);
          const due = s.subscription_status === "trial" ? day(s.trial_expires_at) : day(s.next_billing_date);
          return (
            <li key={s.store_id} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="font-semibold text-text-strong">
                  {s.name}
                  {s.current ? <span className="text-xs font-normal text-text-muted"> · este</span> : null}
                </span>
                <span className="block text-xs text-text-muted">
                  {s.plan_name ?? "—"} · {STATUS[s.subscription_status] ?? s.subscription_status}
                  {due ? ` · ${s.subscription_status === "trial" ? "prueba hasta" : "próximo cobro"} ${due}` : ""}
                  {balance < 0 ? ` · debe ${formatCurrency(String(-balance))}` : balance > 0 ? ` · ${formatCurrency(s.balance)} a favor` : ""}
                </span>
              </span>
              <span className="shrink-0 tabular-nums font-semibold text-text-strong">
                {s.billing_exempt ? "Sin cobro" : s.monthly_amount ? formatCurrency(s.monthly_amount) : "—"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex justify-between border-t border-app-border pt-2 text-sm font-bold text-text-strong">
        <span>Total al mes</span>
        <span className="tabular-nums">{formatCurrency(data.monthly_total)}</span>
      </p>
    </SettingsCard>
  );
}
