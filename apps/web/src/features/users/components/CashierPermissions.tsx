"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { updateCashierPermissionsAction } from "@/features/settings/actions";
import { WriteAction } from "@/features/subscription/components/WriteAction";
import { CASHIER_TRANSFERS_RECEIVE, CASHIER_VOID_OWN } from "@/lib/auth/permissions";

interface Grant {
  key: string;
  title: string;
  description: string;
  label: string;
  on: string;
  off: string;
}

const VOID_OWN: Grant = {
  key: CASHIER_VOID_OWN,
  title: "Anular sus propias ventas",
  description:
    "Solo las que hizo él, mientras la caja del día sigue abierta y con un motivo. Útil cuando el cliente se equivoca o cambia de producto. En el cierre de caja ves quién anuló cuánto.",
  label: "Los cajeros pueden anular sus propias ventas",
  on: "Los cajeros ya pueden anular sus propias ventas",
  off: "Los cajeros ya no pueden anular ventas",
};

const RECEIVE: Grant = {
  key: CASHIER_TRANSFERS_RECEIVE,
  title: "Recibir transferencias",
  description:
    "Confirmar lo que llega de otra sucursal a la suya, y anotar si faltó algo. No puede enviar ni cancelar.",
  label: "Los cajeros pueden recibir transferencias",
  on: "Los cajeros ya pueden recibir transferencias",
  off: "Los cajeros ya no pueden recibir transferencias",
};

/**
 * Permisos extra del cajero: lo que el dueño le deja hacer además de vender. Anular sus
 * propias ventas (con límites que pone la API) y, con Multi-sucursal (Fase 4b), recibir
 * transferencias en su sucursal. Apagados por defecto; se guarda al tocarlos. Se guarda la
 * lista entera, así uno no borra al otro.
 */
export function CashierPermissions({ initial, transfers = false }: { initial: string[]; transfers?: boolean }) {
  const router = useRouter();
  const [permissions, setPermissions] = useState(initial);
  const [saving, setSaving] = useState(false);
  // Recibir se muestra con la función, o si ya estaba dado (para poder quitarlo).
  const grants = transfers || initial.includes(RECEIVE.key) ? [VOID_OWN, RECEIVE] : [VOID_OWN];

  async function toggle(grant: Grant, enabled: boolean) {
    const previous = permissions;
    const next = enabled
      ? [...previous.filter((value) => value !== grant.key), grant.key]
      : previous.filter((value) => value !== grant.key);
    setPermissions(next);
    setSaving(true);
    try {
      const result = await updateCashierPermissionsAction(next);
      if (!result.ok) {
        setPermissions(previous);
        toast.error(result.message || "No se pudo guardar");
        return;
      }
      toast.success(enabled ? grant.on : grant.off);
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
      <WriteAction action="Cambiar permisos" className="mt-3 flex w-full flex-col gap-2">
        {grants.map((grant) => (
          <label
            key={grant.key}
            className="flex w-full cursor-pointer items-start justify-between gap-4 rounded-control border border-app-border p-3"
          >
            <span>
              <span className="block font-semibold text-text-strong">{grant.title}</span>
              <span className="mt-0.5 block text-[13px] text-text-muted">{grant.description}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={grant.label}
              checked={permissions.includes(grant.key)}
              disabled={saving}
              onChange={(event) => void toggle(grant, event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
            />
          </label>
        ))}
      </WriteAction>
    </section>
  );
}
