import type { OrderTab } from "@inventory/core/orders/list";
import type { StorefrontRequestListResponse, StorefrontRequestResponse, StorefrontRequestStatus } from "@inventory/core/orders/types";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useScopeKey } from "./home";

// Pedidos de la vitrina (plan móvil M6.1): lista por estado, detalle, marcar contactado o
// cerrado, pago recibido. Con conexión: los cambia el servidor.

export const ORDERS_PAGE_SIZE = 30;

export function ordersQuery(tab: OrderTab, offset: number) {
  return { limit: ORDERS_PAGE_SIZE, offset, ...(tab === "all" ? {} : { status: tab }) };
}

export function useOrders(tab: OrderTab, enabled: boolean) {
  const scope = useScopeKey();
  return useInfiniteQuery({
    queryKey: ["orders", tab, ...scope],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.request<StorefrontRequestListResponse>("/storefront-requests", { query: ordersQuery(tab, pageParam), signal }),
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    enabled: enabled && !!scope[0],
    retry: false,
  });
}

/** Cuántos pedidos esperan respuesta (Inicio y Más). null si no se pudo saber. */
export function usePendingOrders(enabled = true) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["orders-pending", ...scope],
    queryFn: async ({ signal }) => {
      const list = await api.request<StorefrontRequestListResponse>("/storefront-requests", {
        query: { limit: 1, offset: 0, status: "pending" },
        signal,
        timeoutMs: 8000,
      });
      return list.pending_count;
    },
    enabled: enabled && !!scope[0],
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * Un pedido. La API no tiene GET por id: se busca en las listas ya cargadas y, si se abrió
 * directo (sin pasar por la lista), en los últimos 100.
 */
export function useOrder(id: string | undefined, enabled: boolean) {
  const scope = useScopeKey();
  const client = useQueryClient();
  return useQuery({
    queryKey: ["order", id, ...scope],
    queryFn: async ({ signal }) => {
      const list = await api.request<StorefrontRequestListResponse>("/storefront-requests", { query: { limit: 100, offset: 0 }, signal });
      const found = list.items.find((item) => item.id === id);
      if (!found) throw new Error("No se encontró el pedido. Puede ser muy antiguo: búscalo en la web.");
      return found;
    },
    initialData: () => cachedOrder(client, id),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

function cachedOrder(client: ReturnType<typeof useQueryClient>, id: string | undefined) {
  for (const [, data] of client.getQueriesData<InfiniteData<StorefrontRequestListResponse>>({ queryKey: ["orders"] })) {
    const found = data?.pages.flatMap((page) => page.items).find((item) => item.id === id);
    if (found) return found;
  }
  return undefined;
}

export type OrderChange = { id: string; status: StorefrontRequestStatus } | { id: string; paymentConfirmed: boolean };

export function orderChangeRequest(change: OrderChange) {
  return "status" in change
    ? { path: `/storefront-requests/${change.id}/status`, body: { status: change.status } }
    : { path: `/storefront-requests/${change.id}/payment`, body: { payment_confirmed: change.paymentConfirmed } };
}

/** Cambiar el estado o el pago. El pedido nuevo reemplaza al de las listas y el detalle. */
export function useUpdateOrder() {
  const client = useQueryClient();
  const scope = useScopeKey();
  return useMutation({
    mutationFn: (change: OrderChange) => {
      const { path, body } = orderChangeRequest(change);
      return api.request<StorefrontRequestResponse>(path, { method: "PATCH", body });
    },
    onSuccess: async (order) => {
      client.setQueryData(["order", order.id, ...scope], order);
      client.setQueriesData<InfiniteData<StorefrontRequestListResponse>>({ queryKey: ["orders"] }, (data) =>
        data
          ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => (item.id === order.id ? order : item)) })) }
          : data,
      );
      // Los conteos y las pestañas cambian: se vuelven a pedir (la de pantalla enseguida).
      await Promise.all([
        client.invalidateQueries({ queryKey: ["orders"] }),
        client.invalidateQueries({ queryKey: ["orders-pending"] }),
        client.invalidateQueries({ queryKey: ["orders-pending-age"] }),
        client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
      ]);
    },
  });
}
