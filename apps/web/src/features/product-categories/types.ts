import type { ApiResult } from "@/lib/api/client";
import type { ProductCategoryListResponse } from "@inventory/core/catalog/categories";

// Los tipos viven en packages/core (plan móvil F4).
export type { ProductCategory, ProductCategoryListResponse, ProductCategoryFormValues, ProductCategoryActionState } from "@inventory/core/catalog/categories";

export type ProductCategoryListResult = ApiResult<ProductCategoryListResponse>;
