import type { ApiResult } from "@/lib/api/client";
import type { Product, ProductBatchListResponse, ProductListResponse, StockMovementListResponse } from "@inventory/core/products/types";

// Los tipos viven en @inventory/core (plan móvil C2); acá quedan los de resultado de la API de la web.
export * from "@inventory/core/products/types";

export type ProductListResult = ApiResult<ProductListResponse>;
export type ProductResult = ApiResult<Product>;
export type StockMovementListResult = ApiResult<StockMovementListResponse>;
export type ProductBatchListResult = ApiResult<ProductBatchListResponse>;
