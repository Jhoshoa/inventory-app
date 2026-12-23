"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  loadStoreOptions,
  switchStore,
  unsentBeforeSwitch,
  unsentWarning,
  type StoreOption,
} from "./switchStore";

const ROLE_TEXT: Record<string, string> = { owner: "Dueño", manager: "Encargado", cashier: "Cajero" };

export function storeInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "T";
}

/**
 * Las otras tiendas de la persona en la hoja "Cambiar de tienda" (mockup M2, Fase 2). La
 * actual la dibuja la hoja; aquí van las demás. Antes de cambiar se envía lo pendiente y,
 * si algo queda en el equipo, se avisa (no se pierde: se envía al volver).
 */
export function StoreOptions({ currentStoreId, currentStoreName }: { currentStoreId: string | null; currentStoreName: string }) {
  const [options, setOptions] = useState<StoreOption[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ store: StoreOption; warning: string } | null>(null);

  useEffect(() => {
    let alive = true;
    loadStoreOptions()
      .then((items) => alive && setOptions(items.filter((item) => item.store_id !== currentStoreId)))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [currentStoreId]);

  async function go(store: StoreOption, confirmed = false) {
    if (busy) return;
    setError(null);
    setBusy(store.store_id);
    try {
      if (!confirmed) {
        const warning = unsentWarning(await unsentBeforeSwitch(), currentStoreName);
        if (warning) {
          setConfirm({ store, warning });
          return;
        }
      }
      setConfirm(null);
      const result = await switchStore(store.store_id);
      if (!result.ok) setError(result.message);
    } finally {
      setBusy(null);
    }
  }

  if (loadError) {
    return <p className="text-sm text-text-muted">No se pudieron cargar tus otras tiendas. Revisa tu internet.</p>;
  }
  if (options === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-muted" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Cargando tus tiendas…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {options.map((store) => {
        const disabled = Boolean(store.unavailable_reason) || Boolean(busy);
        return (
          <button
            key={store.store_id}
            type="button"
            onClick={() => go(store)}
            disabled={disabled}
            aria-busy={busy === store.store_id}
            className="flex min-h-[60px] items-center gap-3 rounded-[14px] border border-app-border p-2.5 text-left hover:bg-app-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-app-surface-muted text-sm font-extrabold text-text-strong">
              {storeInitials(store.store_name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold text-text-strong">{store.store_name}</span>
              <span className="block truncate text-[13px] text-text-muted">
                {store.unavailable_reason ?? ROLE_TEXT[store.role] ?? "Cajero"}
              </span>
            </span>
            {busy === store.store_id ? (
              <Loader2 className="h-[18px] w-[18px] animate-spin text-text-muted" aria-label="Cambiando" />
            ) : (
              <ChevronRight className="h-[18px] w-[18px] text-text-disabled" aria-hidden="true" />
            )}
          </button>
        );
      })}
      {confirm ? (
        <div className="flex flex-col gap-2 rounded-[14px] border border-status-warningBorder bg-status-warningBg p-3" role="alert">
          <p className="text-sm text-text-strong">{confirm.warning}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => go(confirm.store, true)} disabled={Boolean(busy)}>
              Cambiar a {confirm.store.store_name}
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
