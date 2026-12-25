// Formatos del negocio: moneda, números, horas (plan Internacional I2).
//
// Siempre se pasa el negocio de forma explícita: en el servidor desde la sesión
// (`storeFormat(session.storeLocale)`) y en componentes cliente con `useStoreFormat()`
// (StoreFormatProvider). Nunca una variable global: el servidor arma páginas de varios
// negocios a la vez y una global las mezclaría (y la hidratación fallaría).
//
// Con Bolivia (o una sesión de antes) el resultado es idéntico al de siempre.

import { BOLIVIA, type StoreLocale } from "./storeLocale";

export const MAX_MONEY_INTEGER_DIGITS = 10;

export type ParsedMoney =
  | { ok: true; value: string }
  | { ok: false; reason: "empty" | "format" | "too_long" | "decimals" };

export interface CurrencyParts {
  /** "Bs", "$", "S/", "R$", "US$"… */
  symbol: string;
  /** El número con los separadores y decimales del país, sin símbolo: "1.250,00". */
  amount: string;
  /** "Bs 10" (true) o "10 €" (false). */
  symbolFirst: boolean;
}

export interface StoreFormat {
  locale: StoreLocale;
  /** "Bs 1.250,00" / "$1.250". */
  formatCurrency(value: string | number): string;
  currencyParts(value: string | number): CurrencyParts;
  /** Como formatCurrency pero con espacios normales, para mensajes de texto (WhatsApp). */
  formatCurrencyText(value: string | number): string;
  /** El número con los decimales de la moneda, sin símbolo: "1.250,00" / "1.250". */
  formatAmount(value: string | number): string;
  /** Solo el símbolo: "Bs". */
  currencySymbol: string;
  /** Lo que se muestra en un campo de monto vacío: "0,00" / "0". */
  moneyPlaceholder: string;
  /** Un monto de la API ("7.50") como se escribe en el campo: "7,50" ("10.00" → "10"; sin
   * centavos, "1250"). Lo que da se vuelve a leer igual con parseMoney. */
  toMoneyInput(value: string | number): string;
  /** Monto escrito por la persona → "1234.50" para la API (ver parseStoreMoney). */
  parseMoney(input: string | null | undefined): ParsedMoney;
  /** Un número cualquiera con los separadores del país. */
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string;
  /** "08:02": hora del negocio, 24 h. */
  formatTimeShort(value: string): string;
  /** "25/12/26, 08:02" en la zona del negocio. */
  formatDateTimeShort(value: string): string;
  /** "25 de diciembre de 2026" en la zona del negocio. */
  formatDateLong(value: string): string;
}

function toNumber(value: string | number) {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

// Node y los navegadores pueden traer ICU distintos con otro espacio alrededor de
// "a. m." o del símbolo (U+0020, U+00A0, U+202F). Se normaliza en las horas, que ya
// causaron un error de hidratación; los montos quedan como siempre.
const WHITESPACE_VARIANTS_RE = /[\u00a0\u2007\u202f\u2009]/g;
function normalizeSpaces(text: string) {
  return text.replace(WHITESPACE_VARIANTS_RE, " ");
}

/** Montos como los escribe la gente.
 * - Con centavos: "30", "30,5", "30,50" o "30.50"; sin separador de miles.
 * - Sin centavos (CLP, PYG): "1250", "1.250" o "1,250" (el separador es de miles); "1250,5"
 *   se rechaza (`decimals`) en vez de redondear sin avisar. */
export function parseStoreMoney(input: string | null | undefined, decimals: number): ParsedMoney {
  const text = (input ?? "").trim();
  if (!text) return { ok: false, reason: "empty" };
  let integer: string;
  let fraction: string | undefined;
  if (decimals === 0) {
    if (/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(text)) {
      integer = text.replace(/[.,]/g, "");
    } else if (/^\d+$/.test(text)) {
      integer = text;
    } else if (/^\d+[.,]\d+$/.test(text)) {
      return { ok: false, reason: "decimals" };
    } else {
      return { ok: false, reason: "format" };
    }
  } else {
    const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text);
    if (!match) return { ok: false, reason: "format" };
    integer = match[1];
    fraction = match[2];
  }
  integer = integer.replace(/^0+(?=\d)/, "");
  if (integer.length > MAX_MONEY_INTEGER_DIGITS) return { ok: false, reason: "too_long" };
  return { ok: true, value: fraction ? `${integer}.${fraction}` : integer };
}

export function moneyInputText(value: string | number, decimals: number) {
  const amount = toNumber(value);
  if (decimals === 0) return String(Math.round(amount));
  const [integer, cents = ""] = amount.toFixed(2).split(".");
  return /^0*$/.test(cents) ? integer : `${integer},${cents}`;
}

function build(locale: StoreLocale): StoreFormat {
  const decimals = locale.currencyDecimals;
  let money: Intl.NumberFormat;
  try {
    money = new Intl.NumberFormat(locale.locale, {
      style: "currency",
      currency: locale.currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } catch {
    return build(BOLIVIA);
  }
  const plain = new Intl.NumberFormat(locale.locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const zone = (() => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: locale.timezone });
      return locale.timezone;
    } catch {
      return BOLIVIA.timezone;
    }
  })();
  const time = new Intl.DateTimeFormat(locale.locale, { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone });
  const dateTime = new Intl.DateTimeFormat(locale.locale, { dateStyle: "short", timeStyle: "short", timeZone: zone });
  const dateLong = new Intl.DateTimeFormat(locale.locale, { day: "2-digit", month: "long", year: "numeric", timeZone: zone });

  const parts = (value: string | number): CurrencyParts => {
    const pieces = money.formatToParts(toNumber(value));
    const symbolIndex = pieces.findIndex((part) => part.type === "currency");
    const numberIndex = pieces.findIndex((part) => part.type === "integer");
    const amount = pieces
      .filter((part) => ["minusSign", "integer", "group", "decimal", "fraction"].includes(part.type))
      .map((part) => part.value)
      .join("");
    return {
      symbol: pieces[symbolIndex]?.value ?? locale.currency,
      amount,
      symbolFirst: symbolIndex === -1 || symbolIndex < numberIndex,
    };
  };

  return {
    locale,
    formatCurrency: (value) => money.format(toNumber(value)),
    currencyParts: parts,
    formatCurrencyText: (value) => normalizeSpaces(money.format(toNumber(value))),
    formatAmount: (value) => plain.format(toNumber(value)),
    currencySymbol: parts(0).symbol,
    moneyPlaceholder: plain.format(0),
    parseMoney: (input) => parseStoreMoney(input, decimals),
    toMoneyInput: (value) => moneyInputText(value, decimals),
    formatNumber: (value, options) => new Intl.NumberFormat(locale.locale, options).format(value),
    formatTimeShort: (value) => normalizeSpaces(time.format(new Date(value))),
    formatDateTimeShort: (value) => normalizeSpaces(dateTime.format(new Date(value))),
    formatDateLong: (value) => {
      try {
        return normalizeSpaces(dateLong.format(new Date(value)));
      } catch {
        return value;
      }
    },
  };
}

const cache = new Map<string, StoreFormat>();

/** Los formatos de un negocio (se arman una vez por combinación y se reusan). */
export function storeFormat(locale: StoreLocale | null | undefined = BOLIVIA): StoreFormat {
  const chosen = locale ?? BOLIVIA;
  const key = [chosen.locale, chosen.currency, chosen.currencyDecimals, chosen.timezone].join("|");
  let format = cache.get(key);
  if (!format) {
    format = build(chosen);
    cache.set(key, format);
  }
  return format;
}

/** Explica por qué un monto no sirve, con los decimales de la moneda. */
export function moneyErrorMessage(reason: Exclude<ParsedMoney, { ok: true }>["reason"], decimals: number) {
  switch (reason) {
    case "empty":
      return "Escribe un monto";
    case "too_long":
      return `Máximo ${MAX_MONEY_INTEGER_DIGITS} dígitos`;
    case "decimals":
      return "Esta moneda no usa centavos";
    default:
      return decimals === 0 ? "Solo números, sin centavos" : "Solo números, hasta 2 decimales";
  }
}
