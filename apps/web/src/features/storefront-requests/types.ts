import type { ApiResult } from "@/lib/api/client";
import type { StorefrontRequestListResponse, StorefrontRequestResponse } from "@inventory/core/orders/types";

export * from "@inventory/core/orders/types";

export type StorefrontRequestListResult = ApiResult<StorefrontRequestListResponse>;

export type StorefrontRequestActionState = {
  ok: boolean;
  message: string;
  /** El pedido como quedó, para actualizar la lista sin recargar. */
  request?: StorefrontRequestResponse;
};
