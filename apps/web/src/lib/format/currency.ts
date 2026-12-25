// Formato boliviano fijo: lo usa Plataforma (lo que cobramos es en Bs) y es el que da
// storeFormat(BOLIVIA). Lo que ve un negocio va por storeFormat / useStoreFormat.
import { parseStoreMoney, type ParsedMoney } from "./storeFormat";

const currencyFormatter = new Intl.NumberFormat("es-BO", {
  style: "currency",
  currency: "BOB",
  maximumFractionDigits: 2,
});

export function formatCurrency(value: string | number) {
  const amount = typeof value === "number" ? value : Number(value);
  return currencyFormatter.format(Number.isFinite(amount) ? amount : 0);
}

export { MAX_MONEY_INTEGER_DIGITS, type ParsedMoney } from "./storeFormat";

/** Normaliza un monto escrito a "1234.50" para la API. `decimals` son los de la moneda del
 * negocio (2 = Bolivia, "30,50"; 0 = CLP/PYG, "1.250" es mil doscientos cincuenta). */
export function parseMoney(input: string | null | undefined, decimals = 2): ParsedMoney {
  return parseStoreMoney(input, decimals);
}
