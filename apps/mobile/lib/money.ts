/**
 * Montos en la moneda del negocio (plan Internacional I3).
 *
 * La sesión trae `currency`, `locale` y `currency_decimals` de la tienda (I1). Mientras la
 * app no tenga sesión, se usa Bolivia: el mismo formato que la web (`Bs 1.250,00`).
 */
export interface MoneyLocale {
  currency: string;
  locale: string;
  currencyDecimals: number;
}

export const BOLIVIA_MONEY: MoneyLocale = { currency: "BOB", locale: "es-BO", currencyDecimals: 2 };

export function formatMoney(amount: number | string, money: MoneyLocale = BOLIVIA_MONEY): string {
  const value = typeof amount === "number" ? amount : Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat(money.locale, {
      style: "currency",
      currency: money.currency,
      minimumFractionDigits: money.currencyDecimals,
      maximumFractionDigits: money.currencyDecimals,
    }).format(safe);
  } catch {
    // Un motor sin Intl completo: el código de la moneda y el número.
    return `${money.currency} ${safe.toFixed(money.currencyDecimals)}`;
  }
}
