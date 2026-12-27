import { buildSalesReportApiQuery, canCompare, canSeeAllBranches, previousRange, salesComparison } from "@inventory/core/reports/summary";
import type { SalesComparison, SalesReport } from "@inventory/core/reports/types";
import type { SaleListResponse } from "@inventory/core/sales/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/data/api";
import { ApiError } from "@/data/api/errors";
import { useSession } from "@/session/sessionStore";
import { useScopeKey } from "./home";

// Reportes (plan móvil M6.2): el reporte de ventas del rango, como Reportes › Ventas de la
// web. Cierres, movimientos y descargas se abren en la web.

export interface ReportRange {
  from: string;
  to: string;
  /** Todas las sucursales juntas (solo el dueño con Reportes consolidados). */
  all: boolean;
}

export type SalesReportResult =
  | { kind: "report"; report: SalesReport; comparison: SalesComparison | null; voided: number | null }
  /** La API responde 400 si el rango es anterior a la apertura de la tienda. */
  | { kind: "before-opening" };

export function salesReportPath(range: Pick<ReportRange, "from" | "to" | "all">) {
  return `/reports/sales?${buildSalesReportApiQuery(range)}`;
}

/**
 * El reporte, la comparación con el período anterior (solo si la tienda ya vendía entonces)
 * y cuántas anuladas hubo (solo en la sucursal: con todas juntas no se muestran, como la
 * web). Lo secundario que falle queda en null; el reporte en sí sí da error.
 */
export async function loadSalesReport(range: ReportRange, signal?: AbortSignal): Promise<SalesReportResult> {
  let report: SalesReport;
  try {
    report = await api.request<SalesReport>(salesReportPath(range), { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) return { kind: "before-opening" };
    throw error;
  }
  const from = report.from_date.slice(0, 10);
  const to = report.to_date.slice(0, 10);
  const previous = previousRange(from, to);
  const [comparison, voided] = await Promise.all([
    canCompare(report, from, to)
      ? api
          .request<SalesReport>(salesReportPath({ ...previous, all: range.all }), { signal, timeoutMs: 8000 })
          .then((before) => salesComparison(report.total_sales, before.total_sales, from, to))
          .catch(() => null)
      : Promise.resolve(null),
    range.all
      ? Promise.resolve(null)
      : api
          .request<SaleListResponse>("/sales", {
            query: { from_date: from, to_date: to, status: "voided", limit: 1, offset: 0 },
            signal,
            timeoutMs: 8000,
          })
          .then((list) => list.total)
          .catch(() => null),
  ]);
  return { kind: "report", report, comparison, voided };
}

export function useSalesReport(range: ReportRange, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["sales-report", range.from, range.to, range.all, ...scope],
    queryFn: ({ signal }) => loadSalesReport(range, signal),
    enabled: enabled && !!scope[0],
    retry: false,
    staleTime: 30_000,
  });
}

interface BranchList {
  consolidated_reports?: boolean;
  items: { id: string; name: string; is_active?: boolean }[];
}

/** ¿Puede elegir "Todas las sucursales"? Solo se pregunta al dueño con 2 o más sucursales. */
export function useCanSeeAllBranches(enabled: boolean) {
  const user = useSession((state) => state.user);
  const asks = enabled && user?.role === "owner" && (user.branches_count ?? 1) > 1;
  const branches = useQuery({
    queryKey: ["report-branches", user?.store_id],
    queryFn: ({ signal }) => api.request<BranchList>("/branches", { signal }),
    enabled: asks,
    retry: false,
    staleTime: 5 * 60_000,
  });
  return asks && canSeeAllBranches(user?.role, branches.data);
}
