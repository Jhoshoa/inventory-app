import type { Metadata } from "next";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { getStoreLocale } from "@/features/settings/api";
import { SettingsHeader } from "@/features/settings/components/SettingsHeader";
import { StoreLocaleForm } from "@/features/settings/components/StoreLocaleForm";
import { canManageSettings } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "País y moneda" };

// Plan Internacional I1: país, moneda y zona horaria del negocio (solo el dueño).
export default async function StoreLocalePage() {
  const session = await requireSession();
  if (!canManageSettings(session.role)) {
    return <ForbiddenState description="Solo el dueño de la tienda puede cambiar el país y la moneda." />;
  }
  const settings = await getStoreLocale().catch((error: unknown) =>
    error instanceof Error ? error : new Error("No se pudo leer el país y la moneda"),
  );
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader section="pais" description="Con qué moneda cobras y en qué hora trabaja tu negocio." />
      {settings instanceof Error ? (
        <DataFetchError resource="el país y la moneda" error={settings.message} />
      ) : (
        <StoreLocaleForm initial={settings} />
      )}
    </div>
  );
}
