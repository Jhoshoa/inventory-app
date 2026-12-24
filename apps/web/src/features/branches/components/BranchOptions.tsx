"use client";

import { useEffect, useState } from "react";
import { Check, ChevronRight, Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { switchStore, unsentBeforeSwitch, unsentWarning } from "@/features/stores/switchStore";
import type { Branch, BranchList } from "../types";

async function loadBranches(): Promise<Branch[]> {
  const response = await fetch("/api/branches", { cache: "no-store" });
  if (!response.ok) throw new Error("branches_unavailable");
  const body = (await response.json()) as Partial<BranchList>;
  return Array.isArray(body.items) ? body.items.filter((branch) => branch.is_active) : [];
}

/**
 * Las sucursales de esta tienda en la hoja "Cambiar" (mockup M2, Fase 3b). Igual que al
 * cambiar de tienda: antes se envía lo pendiente y, si algo queda en el equipo, se avisa
 * (cada sucursal tiene su base sin conexión; se envía al volver a ella).
 */
export function BranchOptions({
  storeId,
  currentBranchId,
  placeName,
}: {
  storeId: string;
  currentBranchId: string | null;
  /** "Tienda · Sucursal" de ahora, para el aviso de ventas sin enviar. */
  placeName: string;
}) {
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ branch: Branch; warning: string } | null>(null);

  useEffect(() => {
    let alive = true;
    loadBranches()
      .then((items) => alive && setBranches(items))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [storeId]);

  async function go(branch: Branch, confirmed = false) {
    if (busy || branch.id === currentBranchId) return;
    setError(null);
    setBusy(branch.id);
    try {
      if (!confirmed) {
        const warning = unsentWarning(await unsentBeforeSwitch(), placeName);
        if (warning) {
          setConfirm({ branch, warning });
          return;
        }
      }
      setConfirm(null);
      const result = await switchStore(storeId, branch.id);
      if (!result.ok) setError(result.message);
    } finally {
      setBusy(null);
    }
  }

  if (loadError) {
    return <p className="text-sm text-text-muted">No se pudieron cargar las sucursales. Revisa tu internet.</p>;
  }
  if (branches === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-muted" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Cargando sucursales…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {branches.map((branch) => {
        const current = branch.id === currentBranchId;
        return (
          <button
            key={branch.id}
            type="button"
            onClick={() => go(branch)}
            disabled={Boolean(busy) && !current}
            aria-current={current ? "true" : undefined}
            aria-busy={busy === branch.id}
            className={`flex min-h-[52px] items-center gap-3 rounded-[14px] border p-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60 ${
              current ? "border-brand-600 bg-brand-50" : "border-app-border hover:bg-app-surface-muted"
            }`}
          >
            <MapPin className="h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold text-text-strong">{branch.name}</span>
              {branch.address ? <span className="block truncate text-[13px] text-text-muted">{branch.address}</span> : null}
            </span>
            {busy === branch.id ? (
              <Loader2 className="h-[18px] w-[18px] animate-spin text-text-muted" aria-label="Cambiando" />
            ) : current ? (
              <Check className="h-5 w-5 text-brand-700" aria-label="Estás aquí" />
            ) : (
              <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
            )}
          </button>
        );
      })}
      {confirm ? (
        <div className="flex flex-col gap-2 rounded-[14px] border border-status-warningBorder bg-status-warningBg p-3" role="alert">
          <p className="text-sm text-text-strong">{confirm.warning}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => go(confirm.branch, true)} disabled={Boolean(busy)}>
              Cambiar a {confirm.branch.name}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
              Quedarme aquí
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="text-sm font-semibold text-status-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
