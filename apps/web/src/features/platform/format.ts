import { formatCurrency } from "@/lib/format/currency";
import type { PlatformStoreItem, PlatformStoreState } from "./types";

// Textos de Plataforma (mockups P2-P7): el estado siempre con fecha.

export type Tone = "success" | "warning" | "danger" | "info" | "default";

const TZ = "America/La_Paz";
// Partes sueltas: algunas versiones de ICU escriben "22/1" aunque se pida 2 dígitos.
const parts = new Intl.DateTimeFormat("en-US", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });

function dateParts(iso: string) {
  const get = (type: string) => parts.formatToParts(new Date(iso)).find((p) => p.type === type)?.value ?? "";
  return { day: get("day").padStart(2, "0"), month: get("month").padStart(2, "0"), year: get("year") };
}
const DAY = 86_400_000;

/** "22/01" en hora de Bolivia. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const { day, month } = dateParts(iso);
  return `${day}/${month}`;
}

/** "22/01/2027". */
export function longDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const { day, month, year } = dateParts(iso);
  return `${day}/${month}/${year}`;
}

export function money(value: string | number | null | undefined): string {
  return value === null || value === undefined ? "—" : formatCurrency(value);
}

function daysLeft(iso: string, now: Date): number {
  return Math.max(Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY), 0);
}

/** "hace 2 días", "hace 5 horas", "hace 10 min", "recién". */
export function ago(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "—";
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} ${hours === 1 ? "hora" : "horas"}`;
  const days = Math.floor(hours / 24);
  return `hace ${days} ${days === 1 ? "día" : "días"}`;
}

const STORE_ROLE: Record<string, string> = { owner: "Dueño", manager: "Encargado", cashier: "Cajero" };

export function storeRoleLabel(role: string): string {
  return STORE_ROLE[role] ?? role;
}

/** D-P6: una solicitud abierta 7 días o más se marca (no se cierra sola). */
export const STALE_REQUEST_DAYS = 7;

export function waitingDays(iso: string, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}

export function isStaleRequest(iso: string, now = new Date()): boolean {
  return waitingDays(iso, now) >= STALE_REQUEST_DAYS;
}

type StateFields = Pick<
  PlatformStoreItem,
  "state" | "next_billing_date" | "grace_ends_at" | "trial_expires_at"
> & { read_only_since?: string | null };

/** Etiqueta y color del estado: "Al día hasta 22/01", "Gracia hasta 30/12", "Consulta desde 16/12"... */
export function stateBadge(store: StateFields, now = new Date()): { label: string; tone: Tone } {
  switch (store.state) {
    case "blocked":
      return { label: "Bloqueada", tone: "danger" };
    case "archived":
      return { label: "Archivada", tone: "default" };
    case "exempt":
      return { label: "Sin cobro", tone: "default" };
    case "read_only": {
      // Desde cuándo: lo guardado, o el fin de la gracia, o el fin de la prueba (prueba que no pagó).
      const since = store.read_only_since ?? store.grace_ends_at ?? store.trial_expires_at;
      return { label: since ? `Consulta desde ${shortDate(since)}` : "En consulta", tone: "danger" };
    }
    case "grace":
      return { label: store.grace_ends_at ? `Gracia hasta ${shortDate(store.grace_ends_at)}` : "En gracia", tone: "warning" };
    case "trial": {
      if (!store.trial_expires_at) return { label: "Prueba", tone: "info" };
      const left = daysLeft(store.trial_expires_at, now);
      return { label: `Prueba · ${left} ${left === 1 ? "día" : "días"}`, tone: "info" };
    }
    case "due_soon":
      return { label: `Vence ${shortDate(store.next_billing_date)}`, tone: "warning" };
    default:
      return {
        label: store.next_billing_date ? `Al día hasta ${shortDate(store.next_billing_date)}` : "Al día",
        tone: "success",
      };
  }
}

export const STATE_FILTERS: { key: PlatformStoreState | "requested"; label: string }[] = [
  { key: "requested", label: "Pidieron pagar" },
  { key: "due_soon", label: "Vencen en 7 días" },
  { key: "grace", label: "En gracia" },
  { key: "read_only", label: "En consulta" },
  { key: "trial", label: "Prueba" },
  { key: "active", label: "Al día" },
  { key: "exempt", label: "Sin cobro" },
  { key: "archived", label: "Archivadas" },
  { key: "blocked", label: "Bloqueadas" },
];

const METHOD: Record<string, string> = { qr: "QR", transfer: "Transferencia", cash: "Efectivo", other: "Otro" };

export function methodLabel(method: string | null | undefined): string {
  return method ? (METHOD[method] ?? method) : "—";
}

export function monthsLabel(months: number): string {
  return `${months} ${months === 1 ? "mes" : "meses"}`;
}

const ACTION: Record<string, string> = {
  "payment.recorded": "Pago registrado",
  "payment.voided": "Pago anulado",
  "grace.extended": "Plazo extendido",
  "billing.updated": "Datos de cobro",
  "store.exempt_changed": "Sin cobro",
  "payment_request.dismissed": "Solicitud descartada",
  "store.blocked": "Tienda bloqueada",
  "store.unblocked": "Tienda desbloqueada",
  "plan.updated": "Precio de plan",
  "store.plan_changed": "Plan o precio de tienda",
  "charge.created": "Cargo creado",
  "charge.voided": "Cargo anulado",
  "addon.price_changed": "Precio de complemento",
  "store.created": "Negocio creado",
  "store_request.decided": "Solicitud respondida",
  "store.feature_changed": "Función de tienda",
  "store.photo_provider_changed": "Dónde van las fotos",
  "store.access_link_sent": "Enlace de acceso enviado",
  "store.due_date_changed": "Vencimiento corregido",
  "plan.created": "Plan creado",
  "plan.retired": "Plan retirado",
  "promotion.created": "Promoción creada",
  "promotion.ended": "Promoción terminada",
  "team.member_added": "Persona sumada al equipo",
  "team.role_changed": "Rol del equipo cambiado",
  "team.member_removed": "Persona quitada del equipo",
  "account_deletion.exported": "Cuenta exportada para borrar",
  "account_deletion.rejected": "Borrado de cuenta rechazado",
  "account_deletion.executed": "Cuenta borrada",
};

/** Tipos para el filtro del Registro, en orden alfabético. */
export const ACTION_FILTERS: { value: string; label: string }[] = Object.entries(ACTION)
  .map(([value, label]) => ({ value, label }))
  .sort((a, b) => a.label.localeCompare(b.label, "es"));

export function actionLabel(action: string): string {
  return ACTION[action] ?? action;
}

const REASON: Record<string, string> = {
  payment_requested: "Pidió pagar",
  payment_confirmed: "Pago registrado",
  payment_registered: "Pago registrado",
  payment_voided: "Pago anulado",
  payment_overdue: "Venció el pago",
  grace_period_expired: "Pasó a modo consulta",
  trial_expired: "Terminó la prueba",
  suspended_store_archived: "Tienda archivada",
  billing_exempt_on: "Marcada sin cobro",
  billing_exempt_off: "Vuelve a tener cobro",
  store_blocked: "Tienda bloqueada",
  store_unblocked: "Tienda desbloqueada",
  plan_changed: "Plan o precio cambiado",
  feature_changed: "Función cambiada",
};

/** Historial interno: los motivos fijos con texto; el motivo libre del personal se muestra tal cual. */
export function historyReason(reason: string): { label: string; isNote: boolean } {
  const known = REASON[reason];
  return known ? { label: known, isNote: false } : { label: reason, isNote: true };
}

function asDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? shortDate(value) : null;
}

const CHANGE_FIELDS: [string, string][] = [
  ["next_billing_date", "vence"],
  ["grace_ends_at", "gracia"],
  ["trial_expires_at", "fin de prueba"],
  ["subscription_status", "estado"],
  ["access_status", "acceso"],
  ["billing_exempt", "sin cobro"],
  ["billing_nit", "NIT"],
  ["plan_code", "plan"],
  ["custom_price", "precio especial"],
  ["monthly_price", "precio"],
  ["extra_branch_price", "sucursal extra"],
  ["is_public", "a la venta"],
  ["kept_stores", "tiendas con precio anterior"],
  ["features", "funciones"],
  ["enabled", "prendida"],
  ["origin", "origen"],
  ["limit", "límite"],
  ["expires_at", "hasta"],
  ["platform_role", "rol"],
  ["photo_provider", "fotos"],
];

/** Clave → nombre, armado con el catálogo de la API (Fase 5e: la web no repite la lista). */
export type FeatureNames = Record<string, string>;

export function featureNames(items: { key: string; name: string }[] | null | undefined): FeatureNames {
  return Object.fromEntries((items ?? []).map((f) => [f.key, f.name]));
}

const VALUE_TEXT: Record<string, string> = {
  standard: "Estándar",
  multi_branch: "Multi-sucursal",
  manual: "a mano",
  plan: "plan",
  trial: "prueba",
  active: "activo",
  past_due: "vencido",
  expired: "expirado",
  suspended: "consulta",
  archived: "archivada",
  blocked: "bloqueada",
  admin: "Administrador",
  billing: "Cobros",
  support: "Soporte",
  cloudinary: "Cloudinary",
  r2: "Cloudflare R2",
  default: "valor general",
};

function show(value: unknown, names: FeatureNames = {}): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "sí" : "no";
  if (Array.isArray(value)) return value.length ? value.map((v) => names[String(v)] ?? String(v)).join(", ") : "ninguna";
  return asDate(value) ?? VALUE_TEXT[String(value)] ?? String(value);
}

/** "22/12/2026 18:47" en hora de Bolivia. */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ }).format(new Date(iso));
  return `${longDate(iso)} ${time}`;
}

/** "vence 22/12 → 22/01 · estado past_due → active". */
export function changeSummary(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  names: FeatureNames = {},
): string {
  if (!after) return "";
  const parts: string[] = [];
  for (const [key, label] of CHANGE_FIELDS) {
    if (!(key in after)) continue;
    const from = before && key in before ? show(before[key], names) : null;
    const to = show(after[key], names);
    if (from === to) continue;
    parts.push(from !== null ? `${label} ${from} → ${to}` : `${label} ${to}`);
  }
  if (typeof after.reference === "string") parts.push(String(after.reference));
  // Cambios de una función: siempre se nombra cuál, aunque la clave no cambie.
  const summary = parts.join(" · ");
  if (typeof after.feature === "string") return `${names[after.feature] ?? after.feature}: ${summary}`;
  // Equipo: siempre se nombra a quién.
  if (typeof after.email === "string" && "platform_role" in after) return `${after.email}: ${summary}`;
  return summary;
}

/** wa.me con el mensaje escrito. Números de 8 dígitos se toman de Bolivia (+591). */
export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  const full = digits.length === 8 ? `591${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

export function paymentMessage(store: { name: string; owner_name?: string | null }, amount: string | null, months = 1): string {
  const hello = store.owner_name ? `Hola ${store.owner_name.split(" ")[0]}` : "Hola";
  const howMuch = amount ? ` son ${money(Number(amount) * months)} (${monthsLabel(months)})` : "";
  return `${hello}, para renovar ${store.name}${howMuch}. Te paso los datos para pagar.`;
}

export function trialConversion(converted: number, ended: number): string {
  if (!ended) return "—";
  return `${converted} de ${ended}`;
}

/** "Estándar · Bs 70/mes", "Precio especial · Bs 50/mes" o "Sin cobro". */
export function priceLabel(store: {
  billing_exempt: boolean;
  monthly_amount: string | null;
  plan_name?: string | null;
  custom_price?: string | null;
  promotion?: { name: string } | null;
}): string {
  if (store.billing_exempt) return "Sin cobro";
  if (!store.monthly_amount) return store.plan_name ?? "—";
  const who = store.custom_price
    ? "Precio especial"
    : store.promotion
      ? `Promoción ${store.promotion.name}`
      : (store.plan_name ?? "Plan");
  return `${who} · ${money(store.monthly_amount)}/mes`;
}

/** Hoy en Bolivia como YYYY-MM-DD. */
export function todayBo(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now);
}

/** Suma días a un YYYY-MM-DD (sin zona: es un día de calendario). */
export function addDaysIso(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Días de calendario entre dos YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000);
}

/** Igual que la API (Planes v2 §3.1): desde hoy hasta 400 días (~13 meses). */
export const DUE_DATE_MAX_DAYS = 400;

/** Primer y último día del mes en curso en Bolivia, como YYYY-MM-DD. */
export function currentMonth(now = new Date()): { from: string; to: string } {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now);
  return { from: `${today.slice(0, 8)}01`, to: today };
}

/** "multi_branch" → "Multi-sucursal" (para cuando no hay datos del plan a mano). */
export function planLabel(code: string): string {
  return VALUE_TEXT[code] ?? code;
}

/** "Chrome en Windows", "Safari en iPhone"… para el Registro (el texto completo va en el tooltip). */
export function deviceLabel(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  if (!os && !browser) return ua.slice(0, 40);
  return [browser, os].filter(Boolean).join(" en ");
}
