import { dayRangeIso } from "@inventory/core/reports/movements";
import type { StockMovement } from "@inventory/core/products/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/data/api";
import type { CashMovement, CloseReport } from "./cash";
import { useScopeKey } from "./home";

// Reportes › Cierres, Movimientos de caja y de stock en el celular (plan móvil F5).

export const SECTION_LIMIT = 100;

interface ListResponse<T> {
  items: T[];
  total: number;
}

export interface ReportRange {
  from: string;
  to: string;
}

export function useClosings(range: ReportRange, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["report-closings", range.from, range.to, ...scope],
    queryFn: ({ signal }) =>
      api.request<ListResponse<CloseReport>>("/store-day/reports", { query: { from_date: range.from, to_date: range.to, limit: SECTION_LIMIT, offset: 0 }, signal }),
    enabled: enabled && !!scope[0],
  });
}

export interface ReportCashMovement extends CashMovement {
  created_by_user_id?: string;
}

export function useCashMovementReport(range: ReportRange, type: string, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["report-cash-movements", range.from, range.to, type, ...scope],
    queryFn: ({ signal }) =>
      api.request<ListResponse<ReportCashMovement>>("/cash-movements", {
        query: { from_date: range.from, to_date: range.to, type: type === "all" ? undefined : type, limit: SECTION_LIMIT, offset: 0 },
        signal,
      }),
    enabled: enabled && !!scope[0],
  });
}

export function useStockMovementReport(range: ReportRange, type: string, timeZone: string, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["report-stock-movements", range.from, range.to, type, timeZone, ...scope],
    queryFn: ({ signal }) => {
      const bounds = dayRangeIso(range.from, range.to, timeZone);
      return api.request<ListResponse<StockMovement>>("/stock-movements", {
        query: { from: bounds.from, to: bounds.to, type: type === "all" ? undefined : type, limit: SECTION_LIMIT, offset: 0 },
        signal,
      });
    },
    enabled: enabled && !!scope[0],
  });
}

/** Nombres de las personas (solo el dueño puede pedirlos): "quién cerró", "quién anotó". */
export function usePeopleNames(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["users", ...scope],
    queryFn: ({ signal }) => api.request<{ items: { id: string; full_name: string | null; email: string }[]; total: number }>("/users?limit=100&offset=0", { signal }),
    select: (data) => Object.fromEntries(data.items.map((user) => [user.id, user.full_name?.trim() || user.email.split("@")[0]])) as Record<string, string>,
    enabled: enabled && !!scope[0],
    staleTime: 5 * 60_000,
  });
}
