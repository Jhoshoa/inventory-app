import { toSalesSummary, type SalesSummary } from "@inventory/core/sales/list";
import { DEFAULT_SALE_LIMIT, buildSalesApiQuery, validateVoidSale } from "@inventory/core/sales/schemas";
import type { Sale, SaleListResponse, SaleStatusFilter, SalesReportTotals } from "@inventory/core/sales/types";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { syncNow } from "@/data/sync/syncEngine";
import { useSession } from "@/session/sessionStore";
import { useScopeKey } from "./home";

// Ventas registradas (plan móvil M6.1): lista por rango, detalle y anular. Lo que no se
// envió todavía vive en el teléfono (Ventas por revisar); esto es lo que ya tiene el servidor.

export interface SalesRange {
  from_date: string;
  to_date: string;
  status: SaleStatusFilter;
}

/** La URL exacta de cada página (separada para probarla sin red). */
export function salesListPath(range: SalesRange, offset: number) {
  return `/sales?${buildSalesApiQuery({ ...range, limit: DEFAULT_SALE_LIMIT, offset })}`;
}

export function useSalesList(range: SalesRange, enabled: boolean) {
  const scope = useScopeKey();
  return useInfiniteQuery({
    queryKey: ["sales", range.from_date, range.to_date, range.status, ...scope],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.request<SaleListResponse>(salesListPath(range, pageParam), { signal }),
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    enabled: enabled && !!scope[0],
    retry: false,
  });
}

/**
 * Totales del rango (GET /reports/sales) y cuántas anuladas hay, como la web. Si alguno
 * no responde (por ejemplo un cajero sin reportes) se muestra lo que haya; null = nada.
 */
export function useSalesSummary(range: Pick<SalesRange, "from_date" | "to_date">, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["sales-summary", range.from_date, range.to_date, ...scope],
    queryFn: async ({ signal }): Promise<SalesSummary | null> => {
      const query = { from_date: range.from_date, to_date: range.to_date };
      const [report, voided] = await Promise.all([
        api.request<SalesReportTotals>("/reports/sales", { query, signal, timeoutMs: 8000 }).catch(() => null),
        api
          .request<SaleListResponse>("/sales", { query: { ...query, status: "voided", limit: 1, offset: 0 }, signal, timeoutMs: 8000 })
          .then((list) => list.total)
          .catch(() => null),
      ]);
      return toSalesSummary(report, voided);
    },
    enabled: enabled && !!scope[0],
    retry: false,
    staleTime: 30_000,
  });
}

export function useSale(id: string | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["sale", id, ...scope],
    queryFn: ({ signal }) => api.request<Sale>(`/sales/${id}`, { signal }),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

/** La venta anulada reemplaza a la de la lista sin volver a pedirla. */
function replaceInLists(client: QueryClient, sale: Sale) {
  client.setQueriesData<InfiniteData<SaleListResponse>>({ queryKey: ["sales"] }, (data) =>
    data
      ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === sale.id ? sale : item)) })) }
      : data,
  );
}

export function voidSaleRequest(id: string, reason: string) {
  return { path: `/sales/${id}/void`, body: { reason: reason.trim() } };
}

/**
 * Anular: el stock vuelve a sus lotes y la venta queda en reportes como anulada. La razón
 * se revisa antes de mandar (las mismas reglas que la web).
 */
export function useVoidSale() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const invalid = validateVoidSale(reason).reason;
      if (invalid) throw new Error(invalid);
      const { path, body } = voidSaleRequest(id, reason);
      return api.request<Sale>(path, { method: "POST", body });
    },
    onSuccess: async (sale) => {
      const user = useSession.getState().user;
      client.setQueryData(["sale", sale.id, user?.store_id ?? "", user?.branch_id ?? ""], sale);
      replaceInLists(client, sale);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["sales-summary"] }),
        client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
        client.invalidateQueries({ queryKey: ["sales-totals"] }),
        client.invalidateQueries({ queryKey: ["product"] }),
        client.invalidateQueries({ queryKey: ["product-batches"] }),
      ]);
      // El stock volvió: Vender lo ve en la próxima descarga (sin esperar).
      void syncNow();
    },
  });
}
