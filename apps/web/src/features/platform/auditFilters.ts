import { ACTION_FILTERS } from "./format";

export interface AuditFilters {
  store_id?: string;
  actor_id?: string;
  action?: string;
  from?: string;
  to?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ACTIONS = new Set(ACTION_FILTERS.map((a) => a.value));

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Filtros válidos de la URL; lo demás se ignora (no se manda texto arbitrario a la API). */
export function parseAuditFilters(raw: Record<string, string | string[] | undefined>): AuditFilters {
  const filters: AuditFilters = {};
  const store = one(raw.store_id);
  const actor = one(raw.actor_id);
  const action = one(raw.action);
  const from = one(raw.from);
  const to = one(raw.to);
  if (store && UUID.test(store)) filters.store_id = store;
  if (actor && UUID.test(actor)) filters.actor_id = actor;
  if (action && ACTIONS.has(action)) filters.action = action;
  if (from && DAY.test(from)) filters.from = from;
  if (to && DAY.test(to)) filters.to = to;
  if (filters.from && filters.to && filters.to < filters.from) delete filters.to;
  return filters;
}

/** URL del Registro con estos filtros (y página, si hay). */
export function auditHref(filters: AuditFilters, offset = 0): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) search.set(key, value);
  if (offset > 0) search.set("offset", String(offset));
  return `/plataforma/registro${search.size ? `?${search}` : ""}`;
}
