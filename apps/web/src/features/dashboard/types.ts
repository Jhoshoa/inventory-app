import type { ApiResult } from "@/lib/api/client";
import type { ProductBatch } from "@/features/products/types";

export interface DashboardSummary {
  sales_today_total: string;
  sales_today_count: number;
  products_total: number;
  low_stock_count: number;
  out_of_stock_count: number;
  latest_sales: DashboardSale[];
  low_stock_products: DashboardProduct[];
  exchange_rates: DashboardExchangeRate[];
  scope: DashboardScope;
  from_date: string | null;
  to_date: string | null;
  timezone: string | null;
  first_business_date: string | null;
  /** Lotes vencidos y en su aviso; faltan en respuestas de un backend anterior. */
  expiring_batches_count?: number;
  expired_batches_count?: number;
  expiry_alerts?: ProductBatch[];
  /** Descuentos vigentes que terminan en los próximos 3 días (solo lo que muestra Inicio). */
  discounts_ending_count?: number;
  discounts_ending?: { id: string; name: string; discount_type: string; discount_value: string; discount_ends_at: string }[];
}

export type DashboardScope = "today" | "month" | "custom";

export interface DashboardSale {
  id: string;
  items?: DashboardSaleItem[];
  total: string;
  payment_method?: string | null;
  status?: string;
  created_at?: string;
}

export interface DashboardSaleItem {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price?: string;
  subtotal?: string;
}

export interface DashboardProduct {
  id: string;
  name: string;
  stock: number;
  min_stock?: number;
}

export interface DashboardExchangeRate {
  id: string;
  source: string;
  buy_price?: string | null;
  sell_price?: string | null;
}

export type DashboardSummaryResult = ApiResult<DashboardSummary>;
