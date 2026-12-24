import type { SetStoreFeatureInput } from "./actions";
import type { StoreFeature } from "./types";

export type FeatureMode = "plan" | "on" | "off";
export type ExpiryChoice = "none" | "30" | "90" | "custom";

export interface FeatureFormState {
  mode: FeatureMode;
  limit: string;
  expiry: ExpiryChoice;
  /** YYYY-MM-DD (Bolivia) cuando expiry = custom. */
  date: string;
  reason: string;
  /** Fase 5d: cobrarla como complemento. */
  charged: boolean;
  /** Desde cuándo: el próximo cobro o hoy los días que faltan. */
  billing: "next" | "prorated";
}

const TZ = "America/La_Paz";

function boliviaDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
}

/** Cómo arranca la hoja: lo que la tienda tiene hoy. */
export function initialFeatureForm(feature: StoreFeature): FeatureFormState {
  const manual = feature.origin === "manual";
  return {
    mode: manual ? (feature.entitled ? "on" : "off") : "plan",
    limit: feature.limit ? String(feature.limit) : "",
    expiry: manual && feature.expires_at ? "custom" : "none",
    date: manual && feature.expires_at ? boliviaDay(feature.expires_at) : "",
    reason: "",
    charged: manual && feature.charged,
    billing: "next",
  };
}

/** Fin del día elegido en Bolivia (UTC-4, sin horario de verano), o N días desde ahora. */
export function expiryIso(choice: ExpiryChoice, date: string, now = new Date()): string | null | undefined {
  if (choice === "none") return null;
  if (choice === "custom") return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T23:59:59-04:00` : undefined;
  return new Date(now.getTime() + Number(choice) * 86_400_000).toISOString();
}

/** Lo que se manda, o null si falta algo (motivo, límite o fecha inválidos). */
export function featureRequest(feature: StoreFeature, form: FeatureFormState, now = new Date()): SetStoreFeatureInput | null {
  const reason = form.reason.trim();
  if (reason.length < 3) return null;
  if (form.mode === "plan") return { mode: "plan", reason };
  let limit: number | null = null;
  if (form.mode === "on" && feature.limit_label && form.limit.trim()) {
    limit = Number(form.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return null;
  }
  const expires = expiryIso(form.expiry, form.date, now);
  if (expires === undefined) return null;
  if (expires && new Date(expires) <= now) return null;
  const body: SetStoreFeatureInput = { mode: form.mode, limit_value: limit, expires_at: expires, reason };
  if (form.mode === "on" && form.charged && canCharge(feature)) {
    body.charged = true;
    // Ya se cobraba: no se vuelve a prorratear.
    if (form.billing === "prorated" && !feature.charged) body.prorate_now = true;
  }
  return body;
}

/** Se puede cobrar como complemento: tiene precio y el plan de la tienda no la trae. */
export function canCharge(feature: Pick<StoreFeature, "addon_price" | "in_plan">): boolean {
  return feature.addon_price !== null && !feature.in_plan;
}

/** Si con lo elegido la tienda tendría la función (sin mirar el global). */
export function wouldHave(feature: StoreFeature, mode: FeatureMode): boolean {
  return mode === "plan" ? feature.in_plan : mode === "on";
}

/** "Activa", "Prendida · global apagado" o "Apagada". */
export function featureStatus(feature: Pick<StoreFeature, "entitled" | "active">): { label: string; tone: "success" | "warning" | "muted" } {
  if (feature.active) return { label: "Activa", tone: "success" };
  if (feature.entitled) return { label: "Prendida · global apagado", tone: "warning" };
  return { label: "Apagada", tone: "muted" };
}

export function originLabel(origin: StoreFeature["origin"]): string {
  return origin === "plan" ? "Plan" : origin === "manual" ? "A mano" : "—";
}

/** "Prendida a mano hasta 21/01/2027 (vencida)" para la ficha; null si no hubo nada vencido. */
export function expiredText(feature: Pick<StoreFeature, "origin" | "expired_at" | "expired_enabled">, date: (iso: string) => string): string | null {
  if (feature.origin === "manual" || !feature.expired_at) return null;
  return `${feature.expired_enabled ? "Prendida" : "Apagada"} a mano hasta ${date(feature.expired_at)} (vencida)`;
}
