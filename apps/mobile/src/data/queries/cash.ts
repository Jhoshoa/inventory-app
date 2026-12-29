import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useScopeKey, type StoreDay } from "./home";

// Caja (plan móvil M4): lo mismo que /dashboard/caja de la web. Todo necesita red: abrir,
// cerrar y los movimientos los registra el servidor (no hay caja sin conexión).

/** GET /store-day/current/closing-preview: lo que debería haber en la caja ahora. */
export interface ClosingPreview {
  business_day_id: string;
  business_date: string;
  opening_cash_amount: string;
  sales_total: string;
  sales_count: number;
  voided_sales_count: number;
  cash_sales_total: string;
  qr_sales_total: string;
  transfer_sales_total: string;
  card_sales_total: string;
  cash_movements_in_total: string;
  cash_movements_out_total: string;
  cash_movements_count: number;
  expected_cash_amount: string;
}

export interface CashMovement {
  id: string;
  movement_type: string;
  direction: string;
  amount: string;
  note: string | null;
  occurred_at: string;
  voided_at: string | null;
  void_reason: string | null;
}

export interface CloseReport extends ClosingPreview {
  opened_at?: string | null;
  closed_at: string;
  counted_cash_amount: string | null;
  cash_difference_amount: string | null;
  closed_by_user_id?: string;
  closing_note?: string | null;
}

interface ListResponse<T> {
  items: T[];
  total: number;
}

/** GET /store/locale: si la moneda todavía se puede cambiar (se fija con la primera caja). */
export interface StoreLocale {
  country: string;
  currency: string;
  currency_locked: boolean;
  timezone?: string | null;
  countries: { code: string; name: string }[];
}

export function useClosingPreview(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["closing-preview", ...scope],
    queryFn: ({ signal }) => api.request<ClosingPreview>("/store-day/current/closing-preview", { signal }),
    enabled: enabled && !!scope[0],
  });
}

export function useCashMovements(businessDayId: string | null | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["cash-movements", ...scope, businessDayId ?? ""],
    queryFn: ({ signal }) =>
      api.request<ListResponse<CashMovement>>("/cash-movements", {
        query: { business_day_id: businessDayId ?? "", include_voided: "true", limit: "100" },
        signal,
      }),
    enabled: enabled && !!businessDayId && !!scope[0],
  });
}

export function useCloseReports(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["close-reports", ...scope],
    queryFn: ({ signal }) => api.request<ListResponse<CloseReport>>("/store-day/reports", { query: { limit: "10" }, signal }),
    enabled: enabled && !!scope[0],
  });
}

/** Un paso de la jornada de hoy: apertura, cierre o reapertura (GET /store-day/current/events). */
export interface StoreDayEvent {
  id: string;
  event_type: "open" | "close" | "reopen" | string;
  note: string | null;
  created_by_user_id: string;
  created_at: string;
}

/** El historial de la jornada, como en la web ("Historial de la jornada"). */
export function useStoreDayEvents(businessDayId: string | null | undefined, enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-day-events", ...scope, businessDayId ?? ""],
    queryFn: ({ signal }) => api.request<StoreDayEvent[]>("/store-day/current/events", { signal }),
    enabled: enabled && !!businessDayId && !!scope[0],
  });
}

export function useStoreLocale(enabled: boolean) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["store-locale", ...scope],
    queryFn: ({ signal }) => api.request<StoreLocale>("/store/locale", { signal }),
    enabled: enabled && !!scope[0],
    retry: false,
  });
}

export type CashAction =
  | { kind: "open"; opening_cash_amount: string | null; opening_note: string | null }
  | { kind: "reopen"; opening_note: string | null }
  | { kind: "close"; counted_cash_amount: string | null; skip_cash_count: boolean; closing_note: string | null }
  | { kind: "movement"; movement_type: string; amount: string; note: string | null }
  | { kind: "void"; id: string; void_reason: string };

/** Lo que cada acción manda a la API (separado para probarlo sin red). */
export function cashActionRequest(action: CashAction): { path: string; body: Record<string, unknown> } {
  switch (action.kind) {
    case "open":
      return { path: "/store-day/open", body: { opening_cash_amount: action.opening_cash_amount, opening_note: action.opening_note } };
    case "reopen":
      return { path: "/store-day/reopen", body: { opening_note: action.opening_note } };
    case "close":
      return {
        path: "/store-day/close",
        body: action.skip_cash_count
          ? { skip_cash_count: true, closing_note: action.closing_note }
          : { counted_cash_amount: action.counted_cash_amount, closing_note: action.closing_note },
      };
    case "movement":
      return { path: "/cash-movements", body: { movement_type: action.movement_type, amount: action.amount, note: action.note } };
    case "void":
      return { path: `/cash-movements/${encodeURIComponent(action.id)}/void`, body: { void_reason: action.void_reason } };
  }
}

/** Abrir, reabrir, cerrar, registrar o anular: después se vuelve a leer todo lo de la caja (y Vender se entera). */
export function useCashAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: CashAction) => {
      const { path, body } = cashActionRequest(action);
      return api.request<StoreDay | CashMovement>(path, { method: "POST", body });
    },
    onSettled: async () => {
      await Promise.all(
        ["store-day", "store-day-events", "closing-preview", "cash-movements", "close-reports", "dashboard-summary", "sales-totals", "store-locale"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
}
