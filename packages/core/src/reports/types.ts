// Reporte de ventas (`GET /reports/sales`). Tipos puros: los usan la web y el celular.

export type ReportRangePreset = "today" | "7d" | "30d" | "month" | "custom";

export interface SalesByBranch {
  branch_id: string;
  name: string;
  total_sales: string;
  sales_count: number;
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

/** Variación contra el mismo largo justo antes ("↑ 6% vs. semana anterior"). */
export interface SalesComparison {
  percent: number;
  label: string;
}
