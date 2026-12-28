// Plan y pagos: las reglas que comparten la web y el celular (el celular solo muestra el
// estado; ver `planCard(..., { neutral: true })`).

/** El formateador de montos de la tienda (la web y el celular pasan el suyo). */
export type Money = (value: string | number) => string;

export interface BillingStatus {
  subscription_status: string;
  access_status: string;
  trial_expires_at: string | null;
  days_until_trial_ends: number | null;
  next_billing_date: string | null;
  days_until_next_billing: number | null;
  grace_days_remaining: number | null;
  is_trial: boolean;
  is_expired: boolean;
  should_warn: boolean;
  /** Sin cobro (la tienda no paga plan). */
  billing_exempt?: boolean;
  /** Fase 5a: lo que paga al mes, en líneas (la misma cuenta que usa la plataforma). */
  plan_name?: string | null;
  monthly_amount?: string | null;
  price_source?: string | null;
  price_lines?: PriceLine[];
  active_branches?: number;
  /** Fase 5b: + a favor, − debe; y los cargos por pagar con su cuenta. */
  balance?: string;
  pending_charges?: PendingCharge[];
}

export interface PendingCharge {
  id: string;
  concept: string;
  amount: string;
  remaining: string;
  created_at: string;
  lines: PriceLine[];
}

export interface PriceLine {
  kind: "plan" | "promotion" | "custom" | "extra_branches" | string;
  concept: string;
  quantity: number;
  unit_price: string;
  amount: string;
}

/** Una línea del historial del dueño: tipo de evento y fechas, nunca notas internas ni correos del personal. */
export interface BillingHistoryEntry {
  id: string;
  kind: string;
  actor: "store" | "team" | "system";
  created_at: string;
  details: { months?: number; next_billing_date?: string; grace_ends_at?: string; trial_expires_at?: string };
}

export type PlanTone = "info" | "success" | "warning" | "danger";

function dayMonthYear(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function days(count: number) {
  return count === 1 ? "1 día" : `${count} días`;
}

export interface PlanCard {
  title: string;
  headline: string;
  detail: string;
  tone: PlanTone;
  canPay: boolean;
}

/**
 * Título, cifra grande, explicación y color de la tarjeta del plan. `neutral` es para la app
 * del celular: Google Play no deja invitar a pagar fuera de su sistema, así que ahí se dice el
 * estado sin "paga" ni "pide tu plan" (y `canPay` es siempre false).
 */
export function planCard(billing: BillingStatus, options: { neutral?: boolean } = {}): PlanCard {
  const card = webPlanCard(billing);
  if (!options.neutral) return card;
  return { ...card, ...NEUTRAL[neutralKey(billing)](billing, card), canPay: false };
}

function neutralKey(billing: BillingStatus): "exempt" | "trial" | "active" | "past_due" | "suspended" {
  if (billing.billing_exempt) return "exempt";
  if (billing.subscription_status === "trial" || billing.subscription_status === "active" || billing.subscription_status === "past_due") {
    return billing.subscription_status;
  }
  return "suspended";
}

const NEUTRAL: Record<ReturnType<typeof neutralKey>, (billing: BillingStatus, card: PlanCard) => Partial<PlanCard>> = {
  exempt: () => ({ detail: "Tu tienda no tiene cobro. Puedes usar todo con normalidad." }),
  trial: (billing) => ({
    detail: billing.trial_expires_at ? `Tu prueba termina el ${dayMonthYear(billing.trial_expires_at)}.` : "Estás en el periodo de prueba.",
  }),
  active: (billing) => ({
    headline: billing.next_billing_date ? `Al día hasta el ${dayMonthYear(billing.next_billing_date).slice(0, 5)}` : "Al día",
  }),
  past_due: (billing) => {
    const left = Math.max(billing.grace_days_remaining ?? 0, 0);
    return {
      headline: left > 0 ? `Quedan ${days(left)} de gracia` : "Último día de gracia",
      detail: "Venció la fecha del plan. Sigues usando la tienda hasta que termine el periodo de gracia.",
    };
  },
  suspended: () => ({
    headline: "Solo consulta",
    detail: "Por ahora no se puede vender ni cargar productos. Tus datos están guardados.",
  }),
};

function webPlanCard(billing: BillingStatus): PlanCard {
  const status = billing.subscription_status;
  if (billing.billing_exempt) {
    return {
      title: "Activo",
      headline: "Sin cobro",
      detail: "Tu tienda no paga plan. Puedes usar todo con normalidad.",
      tone: "success",
      canPay: false,
    };
  }
  if (status === "trial") {
    const left = Math.max(billing.days_until_trial_ends ?? 0, 0);
    const end = billing.trial_expires_at ? dayMonthYear(billing.trial_expires_at) : null;
    return {
      title: "Prueba gratis",
      headline: left > 0 ? `Quedan ${days(left)}` : "Termina hoy",
      detail: end ? `Tu prueba termina el ${end}. Para seguir usando la tienda, pide tu plan antes de esa fecha.` : "Para seguir usando la tienda, pide tu plan antes de que termine.",
      tone: left <= 3 ? "warning" : "info",
      canPay: true,
    };
  }
  if (status === "active") {
    const next = billing.next_billing_date ? dayMonthYear(billing.next_billing_date) : null;
    return {
      title: "Activo",
      headline: next ? `Próximo pago ${next.slice(0, 5)}` : "Al día",
      detail: next ? `Tu plan sigue activo hasta el ${next}.` : "Tu plan está al día.",
      tone: "success",
      canPay: true,
    };
  }
  if (status === "past_due") {
    const left = Math.max(billing.grace_days_remaining ?? 0, 0);
    return {
      title: "En gracia",
      headline: left > 0 ? `Quedan ${days(left)} para pagar` : "Último día para pagar",
      detail: "Tu pago está pendiente. Sigues usando la tienda hasta que termine el periodo de gracia.",
      tone: "warning",
      canPay: true,
    };
  }
  return {
    title: "Suspendido",
    headline: "Solo puedes ver y pagar",
    detail: "Paga tu plan para volver a vender y cargar productos. Tus datos están guardados.",
    tone: "danger",
    canPay: true,
  };
}

const SUBSCRIPTION_TEXT: Record<string, string> = {
  trial: "Prueba",
  active: "Activo",
  past_due: "En gracia",
  expired: "Suspendido",
  canceled: "Cancelado",
};

const ACCESS_TEXT: Record<string, string> = {
  active: "Activo",
  suspended: "Suspendido",
  archived: "Archivado",
  purged: "Eliminado",
};

/** Suscripción, acceso y la fecha que importa según el estado. */
export function planFacts(billing: BillingStatus) {
  const rows: [string, string][] = [
    ["Suscripción", SUBSCRIPTION_TEXT[billing.subscription_status] ?? billing.subscription_status],
    ["Acceso", ACCESS_TEXT[billing.access_status] ?? billing.access_status],
  ];
  if (billing.billing_exempt) {
    rows.push(["Cobro", "Sin cobro"]);
    return rows;
  }
  if (billing.subscription_status === "trial") rows.push(["Fin de la prueba", billing.trial_expires_at ? dayMonthYear(billing.trial_expires_at) : "—"]);
  rows.push(["Próxima facturación", billing.next_billing_date ? dayMonthYear(billing.next_billing_date) : "—"]);
  return rows;
}

/** "21/01" en la hora de la tienda: un vencimiento a las 23:59 no debe salir como el día siguiente. */
function shortDate(iso: string, timeZone: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    const [, month, day] = iso.slice(0, 10).split("-");
    return `${day}/${month}`;
  }
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", timeZone }).format(date);
}

const ACTOR_TEXT: Record<BillingHistoryEntry["actor"], string> = {
  store: "Tú",
  team: "Equipo de Tu Tiendamiga",
  system: "Sistema",
};

/** Texto fijo por tipo de evento: el dueño nunca ve el motivo que escribe el personal. */
function historyText(entry: BillingHistoryEntry, timeZone: string): string {
  const { months, next_billing_date: until, grace_ends_at: grace, trial_expires_at: trialEnd } = entry.details;
  switch (entry.kind) {
    case "payment_requested":
      return "Pediste pagar";
    case "payment_recorded":
      return months ? `Pago registrado · ${months} ${months === 1 ? "mes" : "meses"}` : "Pago registrado";
    case "payment_voided":
      return "Pago anulado";
    case "payment_overdue":
      return grace ? `Venció el pago · gracia hasta el ${shortDate(grace, timeZone)}` : "Venció el pago";
    case "grace_extended":
      return grace ? `Plazo extendido hasta el ${shortDate(grace, timeZone)}` : "Plazo extendido";
    case "grace_ended":
      return "Pasó a modo consulta";
    case "trial_ended":
      return "Terminó la prueba";
    case "archived":
      return "Tienda archivada";
    case "exempt_on":
      return "Sin cobro";
    case "exempt_off":
      return "Vuelve a tener cobro";
    case "features_updated":
      return "Funciones actualizadas";
    case "due_date_changed":
      if (trialEnd) return `Prueba hasta el ${shortDate(trialEnd, timeZone)}`;
      return until ? `Vencimiento ajustado · al día hasta el ${shortDate(until, timeZone)}` : "Vencimiento ajustado";
    default:
      return until ? `Plan actualizado · al día hasta el ${shortDate(until, timeZone)}` : "Plan actualizado";
  }
}

/** "01/11 · Terminó la prueba · Sistema". La web usaba siempre la hora de Bolivia. */
export function historyLine(entry: BillingHistoryEntry, timeZone: string = "America/La_Paz") {
  const date = shortDate(entry.created_at, timeZone);
  return { date, reason: historyText(entry, timeZone), who: ACTOR_TEXT[entry.actor] ?? "Sistema" };
}

/**
 * Fase 5a: las filas de "Lo que pagas al mes". Cada línea dice su cuenta ("2 × Bs 25,00")
 * cuando hay más de una unidad, así el total se puede sumar a mano.
 */
export function priceRows(billing: BillingStatus, formatCurrency: Money): { rows: { label: string; detail: string | null; amount: string }[]; total: string } | null {
  const lines = billing.price_lines ?? [];
  if (billing.billing_exempt || lines.length === 0 || !billing.monthly_amount) return null;
  return {
    rows: lines.map((line) => ({
      label: line.concept,
      detail: line.quantity > 1 || line.kind === "extra_branches" ? `${line.quantity} × ${formatCurrency(line.unit_price)}` : null,
      amount: formatCurrency(line.amount),
    })),
    total: formatCurrency(billing.monthly_amount),
  };
}

/** Fase 5b: el saldo de la cuenta y los cargos por pagar, para "Tu cuenta". */
export function accountSummary(billing: BillingStatus, formatCurrency: Money): { balance: string | null; owes: boolean; pending: { concept: string; detail: string[]; remaining: string }[] } | null {
  const value = Number(billing.balance ?? "0");
  const pending = billing.pending_charges ?? [];
  if (billing.billing_exempt || (value === 0 && pending.length === 0)) return null;
  return {
    balance:
      value > 0 ? `${formatCurrency(billing.balance ?? "0")} a favor` : value < 0 ? `Debes ${formatCurrency(String(-value))}` : null,
    owes: value < 0,
    pending: pending.map((charge) => ({
      concept: charge.concept,
      detail: charge.lines.map((line) => line.concept),
      remaining: formatCurrency(charge.remaining),
    })),
  };
}
