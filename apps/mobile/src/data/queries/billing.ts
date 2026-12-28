import type { BillingHistoryEntry, BillingStatus } from "@inventory/core/settings/billing";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useScopeKey } from "./home";

// Plan (plan móvil F6): solo se muestra el estado. Google Play no deja cobrar ni mandar a
// pagar fuera de su sistema, así que la app no tiene botón de pago ni de cambiar de plan.

export function useBillingStatus(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["billing-status", ...scope],
    queryFn: ({ signal }) => api.request<BillingStatus>("/billing/status", { signal }),
    enabled: enabled && !!scope[0],
  });
}

export function useBillingHistory(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["billing-history", ...scope],
    queryFn: async ({ signal }) => (await api.request<{ items: BillingHistoryEntry[] }>("/billing/history", { signal })).items,
    enabled: enabled && !!scope[0],
  });
}
