import { MAX_MONEY_INTEGER_DIGITS, parseMoney } from "../format/currency";

// Reglas de la caja (plan móvil M4): las usan la web y el móvil. Solo texto y montos, nada
// del navegador ni de React Native.

const TIMEZONE_LABELS: Record<string, string> = {
  "America/La_Paz": "Bolivia (La Paz)",
};

/** "America/La_Paz" → "Bolivia (La Paz)"; otra zona → su ciudad ("America/Santiago" → "Santiago"). */
export function timezoneLabel(timezone: string | null | undefined) {
  if (!timezone) return "";
  return TIMEZONE_LABELS[timezone] ?? timezone.split("/").pop()!.replace(/_/g, " ");
}

export type CashMovementDirection = "in" | "out";

/** Tipos que la API acepta, por dirección (tablero P09). */
export const MOVEMENT_TYPES: Record<CashMovementDirection, Array<{ value: string; label: string }>> = {
  in: [{ value: "cash_in", label: "Entrada" }],
  out: [
    { value: "expense", label: "Gasto" },
    { value: "cash_out", label: "Salida" },
    { value: "withdrawal", label: "Retiro" },
    { value: "deposit", label: "Depósito al banco" },
  ],
};

export function movementTypeLabel(type: string) {
  for (const options of Object.values(MOVEMENT_TYPES)) {
    const match = options.find((option) => option.value === type);
    if (match) return match.label;
  }
  return type;
}

/** "el gasto", "la salida": para "¿Anular el gasto de Bs 30,00?". */
export function movementWithArticle(type: string) {
  const label = movementTypeLabel(type).toLowerCase();
  const feminine = type === "cash_out" || type === "cash_in";
  return `${feminine ? "la" : "el"} ${label}`;
}

/**
 * Lo que falta o sobra al contar: contado − debería haber, en centavos para no
 * arrastrar errores de punto flotante. null si lo escrito no es un monto válido.
 */
export function cashDifference(counted: string, expected: string | null | undefined, decimals = 2) {
  const parsed = parseMoney(counted, decimals);
  if (!parsed.ok || expected === null || expected === undefined) return null;
  const toCents = (value: string) => Math.round(Number(value) * 100);
  const cents = toCents(parsed.value) - toCents(expected);
  return { cents, amount: (Math.abs(cents) / 100).toFixed(2), kind: cents === 0 ? "even" : cents < 0 ? "short" : "over" } as const;
}

/** Si la jornada de hoy ya se cerró: no se abre otra, se reabre la de hoy (regla de la API). */
export function isClosedToday(storeDay: { status: string; id?: string | null; closed_at?: string | null }) {
  return storeDay.status !== "open" && Boolean(storeDay.id && storeDay.closed_at);
}

export function activeMovements<T extends { voided_at?: string | null }>(movements: T[]) {
  return movements.filter((movement) => !movement.voided_at);
}

export const EVENT_LABELS: Record<string, string> = {
  open: "Apertura",
  close: "Cierre",
  reopen: "Reapertura",
};

export function eventLabel(event: { event_type: string }) {
  return EVENT_LABELS[event.event_type] ?? event.event_type;
}

/** Nombre para mostrar; si no está en la lista de personas (cajero o API caída), nada. */
export function personName(names: Record<string, string>, userId: string | null | undefined) {
  return userId ? names[userId] ?? null : null;
}

export const STORE_DAY_NOTE_MAX_LENGTH = 255;

/** Nota de apertura, cierre o reapertura (opcional). Mensaje de error o "". */
export function validateStoreDayNote(value: unknown) {
  if (typeof value !== "string") return "";
  if (value.trim().length > STORE_DAY_NOTE_MAX_LENGTH) return `La nota debe tener máximo ${STORE_DAY_NOTE_MAX_LENGTH} caracteres`;
  return "";
}

export interface MoneyRules {
  required?: boolean;
  /** Apertura y efectivo contado pueden ser 0; un movimiento no. */
  allowZero?: boolean;
  /** Decimales de la moneda del negocio (2 si no se dice). */
  decimals?: number;
}

/** Monto escrito por la persona ("30,50"). Mensaje de error o "". */
export function validateMoneyAmount(value: unknown, label: string, rules: MoneyRules = {}) {
  if (value !== null && value !== undefined && typeof value !== "string") return `${label} no es válido`;
  const decimals = rules.decimals ?? 2;
  const parsed = parseMoney(value ?? null, decimals);
  if (!parsed.ok) {
    if (parsed.reason === "empty") return rules.required ? `${label} es requerido` : "";
    if (parsed.reason === "too_long") return `${label} supera el máximo de ${MAX_MONEY_INTEGER_DIGITS} dígitos`;
    if (decimals === 0) return `${label} va sin centavos (ej. 1.250)`;
    return `${label} debe ser un número con hasta 2 decimales (ej. 30,50)`;
  }
  if (!rules.allowZero && Number(parsed.value) === 0) return `${label} debe ser mayor a 0`;
  return "";
}

export const VOID_REASON_MAX_LENGTH = 255;

export function validateVoidReason(value: unknown) {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason) return "Escribe por qué anulas el movimiento";
  if (reason.length > VOID_REASON_MAX_LENGTH) return `La razón debe tener máximo ${VOID_REASON_MAX_LENGTH} caracteres`;
  return "";
}

const CASH_MOVEMENT_TYPES = new Set(["cash_in", "cash_out", "expense", "deposit", "withdrawal"]);

export function validateCashMovementType(value: unknown) {
  if (typeof value !== "string" || !CASH_MOVEMENT_TYPES.has(value)) return "Elige si es entrada o salida";
  return "";
}
