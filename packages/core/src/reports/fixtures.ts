import type { SalesReport } from "./types";

export function makeReport(overrides: Partial<SalesReport> = {}): SalesReport {
  return {
    from_date: "2026-11-04",
    to_date: "2026-11-10",
    first_business_date: "2026-10-01",
    total_sales: "8412.00",
    sales_count: 241,
    items_count: 512,
    by_payment_method: [
      { payment_method: "qr", total: "2480.00", count: 70 },
      { payment_method: "efectivo", total: "5020.00", count: 150 },
      { payment_method: "tarjeta", total: "0.00", count: 0 },
    ],
    top_products: Array.from({ length: 7 }, (_, index) => ({
      product_id: `p-${index}`,
      product_name: index === 0 ? "Pan de batalla" : `Producto ${index}`,
      quantity: 420 - index * 10,
      total: "210.00",
    })),
    ...overrides,
  };
}
