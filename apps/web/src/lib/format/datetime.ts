// Zona horaria explícita (nunca la del sistema): el servidor y el navegador pueden correr
// en zonas distintas, y sin esto el mismo timestamp se formatea diferente en cada uno
// (errores de hidratación). Cada función recibe la zona del negocio
// (`session.storeLocale.timezone` / `useStoreFormat().locale.timezone`); sin zona es
// La Paz, como antes del plan Internacional (I3).
export const DEFAULT_TIMEZONE = "America/La_Paz";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

/** Un `Intl.DateTimeFormat` por estilo y zona (crearlos es caro). Zona inválida → La Paz. */
function cached(kind: string, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${timeZone}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("es-BO", { ...options, timeZone });
    } catch {
      formatter = new Intl.DateTimeFormat("es-BO", { ...options, timeZone: DEFAULT_TIMEZONE });
    }
    formatterCache.set(key, formatter);
  }
  return formatter;
}

const DATE_TIME_SHORT: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" };
const DATE_LONG: Intl.DateTimeFormatOptions = { day: "2-digit", month: "long", year: "numeric" };
const TIME_SHORT: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };

const businessDateFormatter = new Intl.DateTimeFormat("es-BO", {
  day: "2-digit",
  month: "short",
  timeZone: "UTC",
});

// Node y los navegadores pueden traer versiones de ICU distintas que, para el
// mismo locale/valor, usan un caracter de espacio distinto alrededor de
// "a. m."/"p. m." (espacio normal U+0020 vs. NBSP U+00A0 o espacio angosto
// U+202F). Esa diferencia de un solo caracter invisible ya causo un error de
// hidratacion; se normaliza todo a espacio normal para que el string sea
// siempre identico sin importar el entorno donde se ejecute.
const WHITESPACE_VARIANTS_RE = /[    ]/g;

function normalizeSpaces(text: string): string {
  return text.replace(WHITESPACE_VARIANTS_RE, " ");
}

/** "08:02": hora en la zona del negocio, 24 h. */
export function formatTimeShort(value: string, timeZone: string = DEFAULT_TIMEZONE) {
  return normalizeSpaces(cached("time", timeZone, TIME_SHORT).format(new Date(value)));
}

export function formatDateTimeShort(value: string, timeZone: string = DEFAULT_TIMEZONE) {
  return normalizeSpaces(cached("datetime", timeZone, DATE_TIME_SHORT).format(new Date(value)));
}

export function formatDateLong(value: string, timeZone: string = DEFAULT_TIMEZONE) {
  try {
    return normalizeSpaces(cached("long", timeZone, DATE_LONG).format(new Date(value)));
  } catch {
    return value;
  }
}

/** "2026-12-25": la fecha de hoy (o de `now`) en la zona del negocio. */
export function localDateKey(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE): string {
  const parts = cached("key", timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function formatBusinessDate(value: string) {
  return businessDateFormatter.format(new Date(`${value}T00:00:00.000Z`));
}

export function formatBusinessDateShort(value: string) {
  const [year, month, day] = value.split("-");
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

export function formatDateTimeWithTimezone(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("es-BO", {
    timeZone: timezone,
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  const day = part("day");
  const month = part("month");
  const year = part("year");
  const hour = part("hour");
  const minute = part("minute");
  if (!day || !month || !year || !hour || !minute) return value;
  return `${day}/${month}/${year}, ${hour}:${minute}`;
}
