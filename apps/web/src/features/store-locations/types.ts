import type { ApiResult } from "@/lib/api/client";
import type { StoreLocationListResponse } from "@inventory/core/catalog/locations";

// Viven en packages/core (plan móvil F4).
export type { ProductLocation, ProductLocationKind, ProductLocationSummary, StoreLocation, StoreLocationListResponse, StoreLocationActionState } from "@inventory/core/catalog/locations";
export { LOCATION_KIND_LABEL, MAX_LOCATIONS_PER_PRODUCT, LOCATION_LIMITS } from "@inventory/core/catalog/locations";

export type StoreLocationListResult = ApiResult<StoreLocationListResponse>;
