import type { ApiResult } from "@/lib/api/client";

import type { ProductLocation, ProductLocationKind, ProductLocationSummary } from "@inventory/core/products/locations";

export type { ProductLocation, ProductLocationKind, ProductLocationSummary };

export interface StoreLocation {
  id: string;
  zone: string;
  shelf: string | null;
  level: string | null;
  label: string;
  product_count: number;
}

export interface StoreLocationListResponse {
  items: StoreLocation[];
}

export interface StoreLocationActionState {
  ok: boolean;
  message?: string;
  location?: StoreLocation;
  fieldErrors: Partial<Record<"zone" | "shelf" | "level", string>>;
}

export type StoreLocationListResult = ApiResult<StoreLocationListResponse>;

export const LOCATION_KIND_LABEL: Record<ProductLocationKind, string> = {
  display: "Exhibición",
  storage: "Depósito",
};

/** Mismo limite que el backend (MAX_LOCATIONS_PER_PRODUCT). */
export const MAX_LOCATIONS_PER_PRODUCT = 6;
export const LOCATION_LIMITS = { zone: 50, shelf: 50, level: 30 } as const;
