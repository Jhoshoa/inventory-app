// Chequeo en tiempo de compilación (plan móvil C4): los tipos escritos a mano en el core
// tienen que coincidir con lo que dice la API. Si el backend cambia un campo, `tsc` falla
// acá y dice cuál. No exporta nada que se use en tiempo de ejecución.
import type { MyDeletion } from "../account/deletion";
import type { Product, ProductBatch, StockMovement } from "../products/types";
import type { ProductLocation } from "../products/locations";
import type { StorefrontRequestListResponse, StorefrontRequestResponse } from "../orders/types";
import type { PosProduct } from "../pos/types";
import type { SalesReport } from "../reports/types";
import type { Sale, SaleListResponse, SalesReportTotals } from "../sales/types";
import type { SyncChangePayload, SyncPullResponse, SyncPushResponse } from "../sync/types";
import type { ApiSchema, Fits, Served } from "./index";

/**
 * Excepción conocida: el backend responde `discount_type` como `str` (la base no tiene
 * restricción), aunque solo guarda "percentage" o "fixed" (lo valida al crear y editar).
 * Las apps lo leen como esa unión. Ajustarlo en el backend (docs/mobile/PLAN.md §9) y
 * entonces quitar este `Omit`.
 */
type LooseDiscount<T> = Omit<T, "discount_type"> & { discount_type: "percentage" | "fixed" | null };

type OrderEnums = "status" | "delivery_method";

/** Lo que responde la API entra en el tipo que leen las apps. */
export type ApiResponsesFit = [
  Fits<Served<ApiSchema<"SyncPushResponseDTO">>, SyncPushResponse>,
  Fits<Served<ApiSchema<"SyncPullResponseDTO">>, SyncPullResponse>,
  Fits<LooseDiscount<Served<ApiSchema<"ProductResponseDTO">>>, Product>,
  Fits<LooseDiscount<Served<ApiSchema<"ProductCompactResponseDTO">>>, PosProduct>,
  Fits<Served<ApiSchema<"ProductBatchResponseDTO">>, ProductBatch>,
  Fits<Served<ApiSchema<"StockMovementResponseDTO">>, StockMovement>,
  Fits<Served<ApiSchema<"ProductLocationResponseDTO">>, ProductLocation>,
  // Ventas y pedidos de la vitrina (M6.1). La API declara como texto libre `discount_type` de
  // la venta y `status`/`delivery_method` del pedido; el core los acota a sus valores.
  Fits<Omit<Served<ApiSchema<"SaleResponseDTO">>, "discount_type">, Omit<Sale, "discount_type">>,
  Fits<Omit<Served<ApiSchema<"SaleListResponseDTO">>, "items">, Omit<SaleListResponse, "items">>,
  Fits<Served<ApiSchema<"SalesReportDTO">>, SalesReportTotals>,
  Fits<Served<ApiSchema<"SalesReportDTO">>, SalesReport>,
  Fits<Omit<Served<ApiSchema<"StorefrontRequestResponseDTO">>, OrderEnums>, Omit<StorefrontRequestResponse, OrderEnums>>,
  Fits<Omit<Served<ApiSchema<"StorefrontRequestListResponseDTO">>, "items">, Omit<StorefrontRequestListResponse, "items">>,
  // Pedir el borrado de la cuenta (B2).
  Fits<Served<ApiSchema<"MyDeletionDTO">>, MyDeletion>,
];

/** Lo que mandan las apps entra en lo que acepta la API. */
export type AppRequestsFit = [Fits<SyncChangePayload, ApiSchema<"SyncChangeDTO">>];
