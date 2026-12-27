import type { ApiResult } from "@/lib/api/client";
import type { Sale, SaleListResponse } from "@inventory/core/sales/types";

export * from "@inventory/core/sales/types";

export interface SaleActionState {
  ok: boolean;
  message?: string;
  fieldErrors: Partial<
    Record<"items" | "payment_method" | "customer_name" | "discount_value" | "reason", string>
  >;
  /** La venta anulada, para marcarla en la lista sin volver a cargar. */
  sale?: Sale;
  /** La API respondió 409 (ya estaba anulada). */
  conflict?: boolean;
}

export type SaleListResult = ApiResult<SaleListResponse>;
export type SaleResult = ApiResult<Sale>;
