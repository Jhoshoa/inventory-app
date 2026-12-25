import type { Sale, SaleActionState } from "@/features/sales/types";
import type { PosProduct, StockConflict } from "@inventory/core/pos/types";

// Los tipos de Vender viven en @inventory/core (plan móvil C2); acá queda el estado de la acción de la web.
export * from "@inventory/core/pos/types";

export type CheckoutActionState = SaleActionState & {
  stockConflicts?: StockConflict[];
  refreshedProducts?: PosProduct[];
  /** La venta creada (para "Venta registrada"). */
  sale?: Sale;
};
