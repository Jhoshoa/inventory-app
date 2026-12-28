import { formatCurrency } from "@/lib/format/currency";
import { accountSummary as coreAccountSummary, priceRows as corePriceRows, type BillingStatus } from "@inventory/core/settings/billing";

// Plan y pagos (tablero P12): las reglas viven en @inventory/core (el celular también las usa).
export { historyLine, planCard, planFacts, type PlanCard, type PlanTone } from "@inventory/core/settings/billing";

export function priceRows(billing: BillingStatus) {
  return corePriceRows(billing, formatCurrency);
}

export function accountSummary(billing: BillingStatus) {
  return coreAccountSummary(billing, formatCurrency);
}
