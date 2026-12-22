import { DataFetchError } from "@/components/ui/DataFetchError";
import { listFeatures } from "@/features/platform/api";
import { Card, PageTitle } from "@/features/platform/components/parts";

/** Funciones (PLAN §6.7, mockup P6 C): en qué planes vienen, cuántas tiendas y el global. */
export default async function FeaturesPage() {
  const result = await listFeatures();
  if (!result.ok) return <DataFetchError resource="las funciones" error={result.error.message} />;
  const items = result.data.items;
  const anyOff = items.some((f) => !f.global_on);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title="Funciones"
        description="Una tienda tiene una función si el interruptor global está encendido y su plan la incluye o se la prendieron a mano. Se cambian en la ficha de cada tienda."
      />
      {anyOff ? (
        <p className="rounded-card border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
          Los interruptores globales se cambian en el servidor (Dokploy), no aquí. Con el global apagado, ninguna tienda ve esa
          función aunque la tenga prendida.
        </p>
      ) : null}

      <ul className="flex flex-col gap-3 md:hidden">
        {items.map((f) => (
          <li key={f.key}>
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-bold text-text-strong">{f.name}</p>
                  <p className="text-xs text-text-muted">{f.description}</p>
                </div>
                <GlobalBadge on={f.global_on} />
              </div>
              <p className="mt-2 text-sm text-text-body">
                {f.plans.length ? `En ${f.plans.join(", ")}` : "En ningún plan"} · {stores(f.stores)}
                {f.manual_stores ? ` · ${f.manual_stores} a mano` : ""}
              </p>
            </Card>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-card border border-app-border bg-app-surface md:block">
        <table className="w-full text-sm">
          <thead className="border-b border-app-border bg-app-surface-muted text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
            <tr>
              <th className="px-4 py-3">Función</th>
              <th className="px-4 py-3">Clave</th>
              <th className="px-4 py-3">En planes</th>
              <th className="px-4 py-3">Tiendas</th>
              <th className="px-4 py-3">Global</th>
            </tr>
          </thead>
          <tbody>
            {items.map((f) => (
              <tr key={f.key} className="border-t border-[#F2F4F7] first:border-t-0">
                <td className="px-4 py-3">
                  <span className="block font-bold text-text-strong">{f.name}</span>
                  <span className="block text-xs text-text-muted">{f.description}</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-text-body">{f.key}</td>
                <td className="px-4 py-3 text-text-body">{f.plans.length ? f.plans.join(", ") : "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-text-body">
                  {f.stores}
                  {f.manual_stores ? <span className="block text-xs text-text-muted">{f.manual_stores} a mano</span> : null}
                </td>
                <td className="px-4 py-3">
                  <GlobalBadge on={f.global_on} />
                  <span className="mt-1 block font-mono text-[11px] text-text-muted">{f.global_setting}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function stores(count: number) {
  return `${count} ${count === 1 ? "tienda" : "tiendas"}`;
}

function GlobalBadge({ on }: { on: boolean }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${
        on ? "bg-status-successBg text-status-success" : "bg-app-surface-muted text-text-muted"
      }`}
    >
      {on ? "Encendido" : "Apagado"}
    </span>
  );
}
