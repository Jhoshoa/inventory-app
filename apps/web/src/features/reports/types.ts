import type { ApiResult } from "@/lib/api/client";

export type ReportRangePreset = "today" | "7d" | "30d" | "month" | "custom";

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

export interface SalesByBranch {
  branch_id: string;
  name: string;
  total_sales: string;
  sales_count: number;
}

export interface StockMovementSearchParams extends ReportSearchParams {
  product_id?: string;
  type: StockMovementType;
  limit: number;
  offset: number;
}

export interface SalesByPaymentMethod {
  payment_method: string;
  total: string;
  count: number;
}

export interface TopProduct {
  product_id: string;
  product_name: string;
  quantity: number;
  total: string;
}

export interface SalesReport {
  from_date: string;
  to_date: string;
  first_business_date: string | null;
  total_sales: string;
  sales_count: number;
  items_count: number;
  by_payment_method: SalesByPaymentMethod[];
  top_products: TopProduct[];
  /** Solo en el reporte de todas las sucursales (Fase 3d). */
  by_branch?: SalesByBranch[] | null;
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
