import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { listBranches } from "@/features/branches/api";
import { BranchesManager } from "@/features/branches/components/BranchesManager";
import { showsBranches } from "@/features/branches/types";
import { SettingsHeader } from "@/features/settings/components/SettingsHeader";
import { canManageSettings } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sucursales" };

// Configuración → Sucursales (Fase 3b): solo el dueño, y solo si la tienda tiene la función
// o ya tiene más de una (sin eso, la página no existe: nada nuevo a la vista).
export default async function BranchesPage() {
  const session = await requireSession();
  if (!canManageSettings(session.role)) {
    return <ForbiddenState description="Solo el dueño de la tienda puede administrar las sucursales." />;
  }
  const result = await listBranches();
  if (result && result.ok && !showsBranches(result.data)) notFound();
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader section="sucursales" description="Tus locales: cada uno con su stock, su caja y sus ventas." />
      {!result || !result.ok ? (
        <DataFetchError resource="las sucursales" error={result?.error.message ?? "Tu sesión terminó."} />
      ) : (
        <BranchesManager list={result.data} currentBranchId={session.branchId} />
      )}
    </div>
  );
}
