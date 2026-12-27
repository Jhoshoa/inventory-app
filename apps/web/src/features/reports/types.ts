import type { ApiResult } from "@/lib/api/client";
import type { ReportRangePreset, SalesReport } from "@inventory/core/reports/types";

export type * from "@inventory/core/reports/types";

export type StockMovementType =
  | "all"
  | "sale"
  | "sale_void"
  | "manual_adjustment"
  | "import"
  | "stock_movement";

export interface ReportSearchParams {
  range: ReportRangePreset;
  from: string;
  to: string;
  /** Fase 3d: todas las sucursales juntas (`?sucursal=todas`, solo el dueño con la función). */
  all?: boolean;
}

export interface StockMovementSearchParams extends ReportSearchParams {
  product_id?: string;
  type: StockMovementType;
  limit: number;
  offset: number;
}

export interface StockMovement {
  id: string;
  product_id: string;
  sale_id: string | null;
  movement_type: string;
  quantity_delta: number;
  stock_after: number;
  reason: string | null;
  device_id: string | null;
  created_at: string;
  /** Nombre del producto (null si se borró o con una API anterior). */
  product_name?: string | null;
}

export interface StockMovementListResponse {
  items: StockMovement[];
  total: number;
  limit: number;
  offset: number;
}

export type SalesReportResult = ApiResult<SalesReport>;
export type StockMovementListResult = ApiResult<StockMovementListResponse>;
