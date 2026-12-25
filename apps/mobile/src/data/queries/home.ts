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

/** GET /store-day/current. El cajero recibe solo si está abierta (sin montos). */
export interface StoreDay {
  status: "open" | "closed" | string;
  business_date: string;
  opened_at: string | null;
  timezone?: string | null;
  opening_cash_amount?: string | null;
}

function useScopeKey() {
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
