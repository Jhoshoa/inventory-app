import { summaryQuery, type DateRange, type HomePeriod } from "@inventory/core/reports/home";
import type { SalesReport } from "@inventory/core/reports/types";
import type { StorefrontRequestListResponse } from "@inventory/core/orders/types";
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
    items?: { product_id?: string; product_name: string; quantity: number }[];
  }[];
  timezone?: string | null;
  /** Lo que la web también muestra en Inicio; puede faltar en un backend anterior. */
  low_stock_products?: { id: string; name: string; stock: number; min_stock?: number }[];
  exchange_rates?: { source: string; date?: string; buy_price?: string | null; sell_price?: string | null }[];
  expiring_batches_count?: number;
  expired_batches_count?: number;
  expiry_alerts?: { product_name?: string | null; quantity_remaining: number | string }[];
  discounts_ending_count?: number;
  discounts_ending?: { id: string; name: string; discount_ends_at: string }[];
}

/** GET /store-day/current (la caja de hoy). */
export interface StoreDay {
  /** null si hoy todavía no se abrió. */
  id?: string | null;
  status: "open" | "closed" | string;
  business_date: string;
  opened_at: string | null;
  opened_by_user_id?: string | null;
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

/** El resumen del Inicio para el periodo elegido (Hoy, 7 días, Mes), como la web. */
export function useDashboardSummary(period: HomePeriod = "today", today = "") {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["dashboard-summary", ...scope, period, today],
    queryFn: ({ signal }) => api.request<DashboardSummary>("/dashboard/summary", { query: summaryQuery(period, today), signal }),
    enabled: !!scope[0] && (period === "today" || !!today),
  });
}

/** Totales de un rango (cómo pagaron, productos vendidos, la comparación). null si falla. */
export function useSalesTotals(range: DateRange | null) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["sales-totals", ...scope, range?.from ?? "", range?.to ?? ""],
    queryFn: ({ signal }) =>
      api
        .request<SalesReport>("/reports/sales", { query: { from_date: range!.from, to_date: range!.to }, signal, timeoutMs: 8000 })
        .catch(() => null),
    enabled: !!scope[0] && !!range,
    retry: false,
  });
}

/** Pedidos sin responder y desde cuándo espera el más antiguo (la web pide los últimos 50). */
export function usePendingOrdersAge() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["orders-pending-age", ...scope],
    queryFn: async ({ signal }) => {
      const list = await api.request<StorefrontRequestListResponse>("/storefront-requests", {
        query: { limit: 50, offset: 0, status: "pending" },
        signal,
        timeoutMs: 8000,
      });
      // Vienen de la más nueva a la más antigua.
      return { count: list.pending_count, oldestAt: list.items.at(-1)?.created_at ?? null };
    },
    enabled: !!scope[0],
    retry: false,
    staleTime: 60_000,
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
