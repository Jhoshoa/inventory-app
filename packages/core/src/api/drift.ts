// Chequeo en tiempo de compilación (plan móvil C4): los tipos escritos a mano en el core
// tienen que coincidir con lo que dice la API. Si el backend cambia un campo, `tsc` falla
// acá y dice cuál. No exporta nada que se use en tiempo de ejecución.
import type { Product, ProductBatch, StockMovement } from "../products/types";
import type { ProductLocation } from "../products/locations";
import type { PosProduct } from "../pos/types";
import type { SyncChangePayload, SyncPullResponse, SyncPushResponse } from "../sync/types";
import type { ApiSchema, Fits, Served } from "./index";

/**
 * Excepción conocida: el backend responde `discount_type` como `str` (la base no tiene
 * restricción), aunque solo guarda "percentage" o "fixed" (lo valida al crear y editar).
 * Las apps lo leen como esa unión. Ajustarlo en el backend (docs/mobile/PLAN.md §9) y
 * entonces quitar este `Omit`.
 */
type LooseDiscount<T> = Omit<T, "discount_type"> & { discount_type: "percentage" | "fixed" | null };


/** Lo que responde la API entra en el tipo que leen las apps. */
export type ApiResponsesFit = [
  Fits<Served<ApiSchema<"SyncPushResponseDTO">>, SyncPushResponse>,
  Fits<Served<ApiSchema<"SyncPullResponseDTO">>, SyncPullResponse>,
  Fits<LooseDiscount<Served<ApiSchema<"ProductResponseDTO">>>, Product>,
  Fits<LooseDiscount<Served<ApiSchema<"ProductCompactResponseDTO">>>, PosProduct>,
  Fits<Served<ApiSchema<"ProductBatchResponseDTO">>, ProductBatch>,
  Fits<Served<ApiSchema<"StockMovementResponseDTO">>, StockMovement>,
  Fits<Served<ApiSchema<"ProductLocationResponseDTO">>, ProductLocation>,
];

/** Lo que mandan las apps entra en lo que acepta la API. */
export type AppRequestsFit = [Fits<SyncChangePayload, ApiSchema<"SyncChangeDTO">>];
