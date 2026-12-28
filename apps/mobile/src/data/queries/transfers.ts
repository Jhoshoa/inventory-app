import { asksTransfers } from "@inventory/core/transfers/visibility";
import {
  createTransferPayload,
  receiveTransferPayload,
  updateTransferPayload,
  type ReceivedLine,
  type TransferLine,
} from "@inventory/core/transfers/payload";
import { normalizeStockLoad, stockLoadBody, type ParsedRow, type StockLoadCheck } from "@inventory/core/transfers/stockLoad";
import type { Transfer, TransferBox, TransferDestination, TransferList, TransferSummary } from "@inventory/core/transfers/types";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/data/api";
import { syncNow } from "@/data/sync/syncEngine";
import { useSession } from "@/session/sessionStore";
import { useScopeKey } from "./home";

// Transferencias entre sucursales (plan móvil M5b). Todo con conexión: enviar saca stock de
// esta sucursal y recibir lo suma en la otra, y eso lo decide el servidor (lotes por FEFO).
// Después de cada cambio se baja el catálogo otra vez para que Vender vea el stock nuevo.

export const TRANSFERS_PAGE_SIZE = 20;

/**
 * GET /stock-transfers/summary: cuántas hay por recibir, en camino y en borrador, y si
 * puede enviar. null = no tiene permiso (403) o la tienda no usa transferencias: no se
 * muestra nada. Un dueño con una sola sucursal ni pregunta (como la web).
 */
export function useTransferSummary() {
  const scope = useScopeKey();
  const user = useSession((state) => state.user);
  const asks = !!user && asksTransfers(user.role ?? "cashier", user.branches_count ?? 1);
  return useQuery({
    queryKey: ["transfer-summary", ...scope],
    queryFn: async ({ signal }) => {
      try {
        return await api.request<TransferSummary>("/stock-transfers/summary", { signal, timeoutMs: 8000 });
      } catch (error) {
        if (error instanceof ApiError && (error.status === 403 || error.status === 409)) return null;
        throw error;
      }
    },
    enabled: asks && !!scope[0],
    retry: false,
    staleTime: 60_000,
  });
}

export function useTransferList(box: TransferBox, enabled: boolean) {
  const scope = useScopeKey();
  return useInfiniteQuery({
    queryKey: ["transfers", box, ...scope],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api.request<TransferList>("/stock-transfers", { query: { box, limit: TRANSFERS_PAGE_SIZE, offset: pageParam }, signal }),
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    enabled: enabled && !!scope[0],
    retry: false,
  });
}

export function useTransfer(id: string | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["transfer", id, ...scope],
    queryFn: ({ signal }) => api.request<Transfer>(`/stock-transfers/${id}`, { signal }),
    enabled: enabled && !!id && !!scope[0],
    retry: false,
  });
}

export function useTransferDestinations(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["transfer-destinations", ...scope],
    queryFn: ({ signal }) => api.request<{ items: TransferDestination[] }>("/stock-transfers/destinations", { signal }),
    select: (data) => data.items,
    enabled: enabled && !!scope[0],
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/** Después de un cambio: la transferencia, las listas, el resumen y el stock del teléfono. */
async function afterTransferChange(client: QueryClient, transfer: Transfer, stockMoved: boolean) {
  // La respuesta ya es la transferencia al día: el detalle la muestra sin esperar otra lectura.
  const user = useSession.getState().user;
  client.setQueryData(["transfer", transfer.id, user?.store_id ?? "", user?.branch_id ?? ""], transfer);
  await Promise.all([
    client.invalidateQueries({ queryKey: ["transfers"] }),
    client.invalidateQueries({ queryKey: ["transfer-summary"] }),
    stockMoved ? client.invalidateQueries({ queryKey: ["dashboard-summary"] }) : Promise.resolve(),
    stockMoved ? client.invalidateQueries({ queryKey: ["product"] }) : Promise.resolve(),
    stockMoved ? client.invalidateQueries({ queryKey: ["product-batches"] }) : Promise.resolve(),
  ]);
  // Sin esperar: si falla, el catálogo se pone al día en la próxima sincronización.
  if (stockMoved) void syncNow();
}

export type SaveTransferInput =
  | { mode: "create"; toBranchId: string; items: TransferLine[]; note: string; clientKey: string }
  | { mode: "edit"; transferId: string; items: TransferLine[]; note: string };

/** El pedido exacto a la API (separado para probarlo sin red). */
export function saveTransferRequest(input: SaveTransferInput): { path: string; method: "POST" | "PUT"; body: object } {
  if (input.mode === "create") return { path: "/stock-transfers", method: "POST", body: createTransferPayload(input) };
  return { path: `/stock-transfers/${input.transferId}`, method: "PUT", body: updateTransferPayload(input) };
}

/** Guardar el borrador (crear o editar). No mueve stock. */
export function useSaveTransfer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveTransferInput) => {
      const { path, method, body } = saveTransferRequest(input);
      return api.request<Transfer>(path, { method, body });
    },
    onSuccess: (transfer) => afterTransferChange(client, transfer, false),
  });
}

export type TransferStep = { kind: "send"; id: string } | { kind: "cancel"; id: string } | { kind: "receive"; id: string; items: ReceivedLine[] };

export function transferStepRequest(step: TransferStep): { path: string; body?: object } {
  if (step.kind === "receive") return { path: `/stock-transfers/${step.id}/receive`, body: receiveTransferPayload(step.items) };
  return { path: `/stock-transfers/${step.id}/${step.kind}` };
}

/** Enviar, recibir o cancelar: los tres mueven stock (cancelar lo enviado lo devuelve). */
export function useTransferStep() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (step: TransferStep) => {
      const { path, body } = transferStepRequest(step);
      return api.request<Transfer>(path, { method: "POST", body });
    },
    onSuccess: (transfer) => afterTransferChange(client, transfer, true),
  });
}

/**
 * POST /stock-loads (plan móvil F5): revisar la planilla (`apply=false`) o sumarla a esta
 * sucursal con la clave de la revisión, así un reintento no suma dos veces. Al cargar se
 * pone al día el stock del teléfono.
 */
export function useStockLoad() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ rows, apply, loadKey, confirmRepeat }: { rows: ParsedRow[]; apply: boolean; loadKey?: string | null; confirmRepeat?: boolean }) =>
      normalizeStockLoad(
        await api.request<StockLoadCheck>("/stock-loads", { method: "POST", body: stockLoadBody(rows, apply, { loadKey, confirmRepeat }), timeoutMs: 60_000 }),
      ),
    onSuccess: async (result) => {
      if (!result.applied && !result.already_applied) return;
      await Promise.all([
        client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
        client.invalidateQueries({ queryKey: ["product"] }),
        client.invalidateQueries({ queryKey: ["product-batches"] }),
      ]);
      void syncNow();
    },
  });
}
