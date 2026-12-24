import { Lock } from "lucide-react";

/**
 * Fase 4d: la sucursal en la que se está quedó en solo lectura porque Multi-sucursal ya no
 * está activa (§6.10). Se dice arriba de todo, así nadie lo descubre recién al cobrar.
 */
export function BranchReadOnlyStrip({ branchName }: { branchName: string | null }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-control border border-status-warningBorder bg-status-warningBg px-3 py-2 text-[13px] text-text-body"
    >
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" aria-hidden="true" />
      <span>
        <strong className="text-text-strong">{branchName ?? "Esta sucursal"} está en solo lectura</strong>: Multi-sucursal ya no
        está activa. Puedes ver sus datos, cerrar la caja y recibir o cancelar lo que está en camino; para vender aquí,
        escríbenos para activarla o cambia a la Principal.
      </span>
    </p>
  );
}
