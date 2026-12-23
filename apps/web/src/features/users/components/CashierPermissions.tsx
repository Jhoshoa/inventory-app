"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { updateCashierPermissionsAction } from "@/features/settings/actions";
import { WriteAction } from "@/features/subscription/components/WriteAction";
import { CASHIER_VOID_OWN } from "@/lib/auth/permissions";

/**
 * Permisos extra del cajero: lo que el dueño le deja hacer además de vender. Hoy uno,
 * anular sus propias ventas, con límites que pone la API (solo las suyas, solo con la caja
 * del día abierta, con motivo). Apagado por defecto; se guarda al tocarlo.
 */
export function CashierPermissions({ initial }: { initial: string[] }) {
  const router = useRouter();
  const [permissions, setPermissions] = useState(initial);
  const [saving, setSaving] = useState(false);
  const canVoidOwn = permissions.includes(CASHIER_VOID_OWN);

  async function toggleVoidOwn(enabled: boolean) {
    const previous = permissions;
    const next = enabled
      ? [...previous.filter((value) => value !== CASHIER_VOID_OWN), CASHIER_VOID_OWN]
      : previous.filter((value) => value !== CASHIER_VOID_OWN);
    setPermissions(next);
    setSaving(true);
    try {
      const result = await updateCashierPermissionsAction(next);
      if (!result.ok) {
        setPermissions(previous);
        toast.error(result.message || "No se pudo guardar");
        return;
      }
      toast.success(enabled ? "Los cajeros ya pueden anular sus propias ventas" : "Los cajeros ya no pueden anular ventas");
      router.refresh();
    } catch {
      setPermissions(previous);
      toast.error("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="cashier-permissions-title" className="rounded-card border border-app-border bg-app-surface p-4 text-sm">
      <h2 id="cashier-permissions-title" className="text-[15px] font-bold text-text-strong">
        Permisos del cajero
      </h2>
      <p className="mt-1 text-[13px] text-text-muted">Lo que le dejas hacer además de vender. Todo viene apagado.</p>
      <WriteAction action="Cambiar permisos" className="mt-3 w-full">
        <label className="flex w-full cursor-pointer items-start justify-between gap-4 rounded-control border border-app-border p-3">
          <span>
            <span className="block font-semibold text-text-strong">Anular sus propias ventas</span>
            <span className="mt-0.5 block text-[13px] text-text-muted">
              Solo las que hizo él, mientras la caja del día sigue abierta y con un motivo. Útil cuando el cliente se
              equivoca o cambia de producto. En el cierre de caja ves quién anuló cuánto.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Los cajeros pueden anular sus propias ventas"
            checked={canVoidOwn}
            disabled={saving}
            onChange={(event) => void toggleVoidOwn(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
          />
        </label>
      </WriteAction>
    </section>
  );
}
