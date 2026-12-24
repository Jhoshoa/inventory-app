"use client";

import { MapPin } from "lucide-react";

export interface BranchChoice {
  id: string;
  name: string;
  is_primary: boolean;
}

/**
 * Casillas de sucursales (Fase 3c): dónde trabaja un Encargado o Cajero. Siempre queda al
 * menos una marcada (la última no se puede desmarcar).
 */
export function BranchPicker({
  branches,
  value,
  onChange,
  legend = "Sucursales",
  disabled = false,
}: {
  branches: BranchChoice[];
  value: string[];
  onChange: (next: string[]) => void;
  legend?: string;
  disabled?: boolean;
}) {
  function toggle(id: string) {
    if (value.includes(id)) {
      if (value.length > 1) onChange(value.filter((item) => item !== id));
      return;
    }
    // En el orden del negocio (la Principal primero).
    onChange(branches.map((branch) => branch.id).filter((item) => item === id || value.includes(item)));
  }

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-semibold text-text-body">{legend}</legend>
      {branches.map((branch) => {
        const checked = value.includes(branch.id);
        const last = checked && value.length === 1;
        return (
          <label
            key={branch.id}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-card border px-3 py-2 ${
              checked ? "border-brand-700 bg-brand-50" : "border-app-borderStrong"
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggle(branch.id)}
              aria-describedby={last ? `branch-last-${branch.id}` : undefined}
              className="accent-brand-700"
            />
            <MapPin className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-text-strong">{branch.name}</span>
            {last ? (
              <span id={`branch-last-${branch.id}`} className="text-[12px] text-text-muted">
                Al menos una
              </span>
            ) : null}
          </label>
        );
      })}
    </fieldset>
  );
}

/** "Principal, Centro" con los nombres de las sucursales elegidas. */
export function branchNames(branches: BranchChoice[], ids: string[] | null | undefined): string {
  if (!ids?.length) return "";
  return branches
    .filter((branch) => ids.includes(branch.id))
    .map((branch) => branch.name)
    .join(", ");
}
