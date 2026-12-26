import { useQuery } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useSession } from "@/session/sessionStore";

/** GET /dashboard/summary (lo que usa el Inicio de la web). */
export interface DashboardSummary {
  sales_today_total: string;
  sales_today_count: number;
  products_total: number;
  low_stock_count: number;
  out_of_stock_count: number;
  latest_sales: {
    id: string;
    total: string;
    payment_method: string;
    created_at: string;
    status?: string;
    customer_name?: string | null;
    items?: unknown[];
  }[];
  timezone?: string | null;
}

/** GET /store-day/current (la caja de hoy). */
export interface StoreDay {
  /** null si hoy todavía no se abrió. */
  id?: string | null;
  status: "open" | "closed" | string;
  business_date: string;
  opened_at: string | null;
  closed_at?: string | null;
  timezone?: string | null;
  opening_cash_amount?: string | null;
  counted_cash_amount?: string | null;
  cash_difference_amount?: string | null;
  /** Primer día con caja del negocio; null si nunca se abrió. */
  first_business_date?: string | null;
}

export function useScopeKey() {
  const user = useSession((state) => state.user);
  return [user?.store_id ?? "", user?.branch_id ?? ""] as const;
}

export function useDashboardSummary() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["dashboard-summary", ...scope],
    queryFn: ({ signal }) => api.request<DashboardSummary>("/dashboard/summary", { query: { scope: "today" }, signal }),
    enabled: !!scope[0],
  });
}

export function useStoreDay() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-day", ...scope],
    queryFn: ({ signal }) => api.request<StoreDay>("/store-day/current", { signal }),
    enabled: !!scope[0],
  });
}
