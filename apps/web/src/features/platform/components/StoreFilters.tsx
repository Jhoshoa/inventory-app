"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { STATE_FILTERS } from "../format";

/** Buscar y filtrar por estado (PLAN §6.2). Todo vive en la URL: se puede compartir y volver atrás. */
export function StoreFilters({
  counts,
  features,
}: {
  counts: Record<string, number>;
  /** Del catálogo de la API (Fase 5e). Vacío si no cargó: el filtro no se muestra. */
  features: { key: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const active = params.get("requested") === "true" ? "requested" : (params.get("state") ?? "");
  const [q, setQ] = useState(params.get("q") ?? "");
  const input = useRef<HTMLInputElement>(null);

  function go(next: Record<string, string | null>) {
    const search = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value) search.set(key, value);
      else search.delete(key);
    }
    search.delete("offset");
    router.replace(`${pathname}${search.size ? `?${search}` : ""}`);
  }

  // "/" enfoca la búsqueda (PLAN §11).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || target?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          go({ q: q.trim() || null });
        }}
        className="relative"
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
        <Input
          ref={input}
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          onBlur={() => (q.trim() !== (params.get("q") ?? "") ? go({ q: q.trim() || null }) : undefined)}
          placeholder="Negocio, dueño, correo, teléfono o NIT"
          aria-label="Buscar tienda"
          className="h-11 pl-9"
          maxLength={100}
        />
      </form>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filtrar">
        <Chip pressed={!active} onClick={() => go({ state: null, requested: null })}>
          Todas
        </Chip>
        {STATE_FILTERS.map((filter) => {
          const count = counts[filter.key];
          return (
            <Chip
              key={filter.key}
              pressed={active === filter.key}
              onClick={() =>
                filter.key === "requested"
                  ? go({ requested: active === "requested" ? null : "true", state: null })
                  : go({ state: active === filter.key ? null : filter.key, requested: null })
              }
            >
              {filter.label}
              {count ? <span className="ml-1.5 opacity-70">{count}</span> : null}
            </Chip>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Más filtros">
        <Chip
          pressed={params.get("inactive") === "true"}
          onClick={() => go({ inactive: params.get("inactive") === "true" ? null : "true" })}
        >
          Sin actividad 14 días
          {counts.inactive ? <span className="ml-1.5 opacity-70">{counts.inactive}</span> : null}
        </Chip>
        {features.length ? (
          <label className="flex items-center gap-2 text-sm text-text-muted">
            Con la función
            <select
              value={params.get("feature") ?? ""}
              onChange={(event) => go({ feature: event.target.value || null })}
              className="h-9 rounded-control border border-app-border bg-app-surface px-2 text-sm text-text-body"
            >
              <option value="">Cualquiera</option>
              {features.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </div>
  );
}
