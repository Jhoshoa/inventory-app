import type { FeatureOption, StoreRequestItem } from "./api/billing";

// Fase 5c: solicitudes del dueño a la plataforma.

const STATUS = { open: "Pendiente", approved: "Aprobada", rejected: "Rechazada" } as const;

export function requestTitle(
  r: Pick<StoreRequestItem, "kind" | "store_name" | "feature_key" | "branches_wanted"> & { feature_name?: string | null },
): string {
  if (r.kind === "new_store") return `Otro negocio: ${r.store_name ?? "sin nombre"}`;
  if (r.kind === "more_branches") return `${r.branches_wanted ?? 1} ${r.branches_wanted === 1 ? "sucursal más" : "sucursales más"}`;
  return `Función: ${r.feature_name ?? r.feature_key ?? ""}`;
}

export function requestStatus(status: StoreRequestItem["status"]): string {
  return STATUS[status] ?? status;
}

/** Validación del formulario antes de enviar (la API valida igual). */
export function requestProblem(
  kind: StoreRequestItem["kind"],
  form: { storeName: string; branches: string; feature: string },
  options: Pick<FeatureOption, "key">[] = [],
): string | null {
  if (kind === "new_store" && form.storeName.trim().length < 3) return "Escribe el nombre del negocio nuevo.";
  if (kind === "more_branches") {
    const n = Number(form.branches);
    if (!Number.isInteger(n) || n < 1 || n > 50) return "¿Cuántas sucursales más? (1 a 50)";
  }
  if (kind === "feature" && !options.some((f) => f.key === form.feature)) return "Elige una función.";
  return null;
}
