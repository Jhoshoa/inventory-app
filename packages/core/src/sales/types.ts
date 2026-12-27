// Ventas: lo que devuelve la API (`/sales`). Lo usan la web y el móvil.
export interface SaleItem {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: string;
  subtotal: string;
}

export interface Sale {
  id: string;
  items: SaleItem[];
  subtotal: string;
  discount_type: "percentage" | "fixed" | "product" | null;
  discount_value: string;
  discount_amount: string;
  total: string;
  payment_method: string;
  status: "completed" | "voided" | string;
  business_day_id: string | null;
  business_date: string | null;
  created_by_user_id: string | null;
  /** Quién vendió (B6). */
  created_by_name?: string | null;
  customer_name?: string | null;
  /** "web-pos" = en línea; otro = hecha sin conexión y enviada después. */
  device_id?: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  /** Quién la anuló (B6). */
  voided_by_name?: string | null;
  /** Venta sin conexión hecha por otra persona: quién la envió después. */
  synced_by_name?: string | null;
  /** Si quien la mira puede anularla ahora (lo decide la API; falta en una API anterior). */
  can_void?: boolean | null;
}

export type SaleStatusFilter = "all" | "completed" | "voided";

export interface SaleSearchParams {
  from_date?: string;
  to_date?: string;
  status: SaleStatusFilter;
  limit: number;
  offset: number;
}

export interface SaleListResponse {
  items: Sale[];
  total: number;
  limit: number;
  offset: number;
  from_date: string;
  to_date: string;
  timezone: string;
  first_business_date: string | null;
}

export interface CreateSalePayload {
  items: Array<{ product_id: string; quantity: number }>;
  payment_method: string;
  device_id?: string;
  customer_name?: string | null;
  discount_type?: "percentage" | "fixed" | null;
  discount_value?: string;
}

/** Lo que usa el resumen de ventas de `GET /reports/sales` (el tipo completo vive en reportes). */
export interface SalesReportTotals {
  total_sales: string;
  sales_count: number;
  by_payment_method: { payment_method: string; total: string; count: number }[];
}
