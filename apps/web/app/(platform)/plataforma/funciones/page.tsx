import { DataFetchError } from "@/components/ui/DataFetchError";
import { getPlatformMe, listCapabilities, listFeatures } from "@/features/platform/api";
import { AddonPriceButton } from "@/features/platform/components/AddonPriceDialog";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { money } from "@/features/platform/format";

/**
 * Funcionalidades (Planes v2 §3.2): todo lo que hace la app. Arriba las opcionales (por plan,
 * con su global y cuántas tiendas); abajo lo que viene en todos los planes, por área.
 */
export default async function FeaturesPage() {
  const [result, catalog, me] = await Promise.all([listFeatures(), listCapabilities(), getPlatformMe()]);
  const canPrice = me.ok && me.data.permissions.includes("platform.plans.manage");
  if (!result.ok) return <DataFetchError resource="las funciones" error={result.error.message} />;
  const items = result.data.items;
  const baseAreas = catalog.ok
    ? catalog.data.areas
        .map((area) => ({ ...area, items: area.items.filter((c) => c.kind === "base") }))
        .filter((area) => area.items.length)
    : [];
  const anyOff = items.some((f) => !f.global_on);

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title="Funcionalidades"
        description="Todo lo que hace la app. Las opcionales se incluyen por plan o se prenden a mano en la ficha de cada tienda; el resto viene en todos los planes."
      />
      <h2 className="text-lg font-bold text-text-strong">Opcionales</h2>
      <p className="-mt-2 text-sm text-text-muted">
        Una tienda tiene una opcional si el interruptor global está encendido y su plan la incluye o se la prendieron a mano.
      </p>
      {anyOff ? (
        <p className="rounded-card border border-status-warningBorder bg-status-warningBg p-3 text-sm text-status-warning">
          Los interruptores globales se cambian en el servidor (Dokploy), no aquí. Con el global apagado, ninguna tienda ve esa
          función aunque la tenga prendida.
        </p>
      ) : null}
      <p className="text-sm text-text-muted">
        <b className="text-text-strong">Complemento:</b> el precio al mes si la vendes aparte. Solo se cobra a las tiendas
        donde la marques como cobrada; las pruebas y lo que trae el plan no se cobran.
      </p>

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
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-sm text-text-body">Complemento: {f.addon_price ? `${money(f.addon_price)}/mes` : "no se vende aparte"}</p>
                {canPrice ? <AddonPriceButton feature={f} /> : null}
              </div>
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
              <th className="px-4 py-3">Complemento</th>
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
                <td className="whitespace-nowrap px-4 py-3 text-text-body">
                  <span className="block">{f.addon_price ? `${money(f.addon_price)}/mes` : "—"}</span>
                  {canPrice ? (
                    <span className="mt-1 block">
                      <AddonPriceButton feature={f} />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-2 text-lg font-bold text-text-strong">En todos los planes</h2>
      {catalog.ok ? (
        <div className="grid gap-3 md:grid-cols-2">
          {baseAreas.map((area) => (
            <Card key={area.name} title={area.name}>
              <ul className="flex flex-col gap-3">
                {area.items.map((c) => (
                  <li key={c.key}>
                    <p className="text-sm font-bold text-text-strong">
                      {c.name}
                      <span className="ml-2 text-xs font-normal text-text-muted">{c.who.join(" y ")}</span>
                    </p>
                    <p className="text-xs text-text-muted">{c.description}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : (
        <DataFetchError resource="el catálogo" error={catalog.error.message} />
      )}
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
