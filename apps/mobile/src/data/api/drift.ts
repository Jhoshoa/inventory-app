// Chequeo en tiempo de compilación (plan móvil C4): los tipos de la API escritos a mano en
// la app tienen que coincidir con apps/backend/openapi.json (vía @inventory/core/api).
// Si el backend cambia un campo que la app lee, `pnpm typecheck` falla acá.
import type { ApiSchema, Fits, Served } from "@inventory/core/api";
import type { SyncPullChange, SyncPushResponse } from "@inventory/core/sync";
import type { CashMovement, CloseReport, ClosingPreview, StoreLocale } from "@/data/queries/cash";
import type { DashboardSummary, StoreDay } from "@/data/queries/home";
import type { ProductCategoryList, StoreDiscountSettings } from "@/data/queries/products";
import type { Product, ProductBatchListResponse, StockMovementListResponse } from "@inventory/core/products";
import type { AuthResponse } from "@/session/types";

export type MobileApiResponsesFit = [
  // `user` el backend lo declara como `dict` libre: se revisa el resto de la respuesta.
  Fits<Omit<Served<ApiSchema<"AuthResponseDTO">>, "user">, Omit<AuthResponse, "user">>,
  Fits<Served<ApiSchema<"DashboardSummaryDTO">>, DashboardSummary>,
  Fits<Served<ApiSchema<"StoreDayResponseDTO">>, StoreDay>,
  // Caja (M4).
  Fits<Served<ApiSchema<"StoreDayClosingPreviewDTO">>, ClosingPreview>,
  Fits<Served<ApiSchema<"StoreDayCloseReportDTO">>, CloseReport>,
  Fits<Served<ApiSchema<"CashMovementResponseDTO">>, CashMovement>,
  Fits<Served<ApiSchema<"StoreLocaleResponseDTO">>, StoreLocale>,
  // Productos (M5): el detalle, sus lotes, su historial y las categorías.
  // `discount_type` la API lo declara como texto libre; el core lo acota a percentage | fixed.
  Fits<Served<ApiSchema<"ProductResponseDTO">>, Omit<Product, "next_expiry" | "discount_type">>,
  Fits<Served<ApiSchema<"ProductBatchListResponseDTO">>, ProductBatchListResponse>,
  Fits<Served<ApiSchema<"StockMovementListResponseDTO">>, StockMovementListResponse>,
  Fits<Served<ApiSchema<"ProductCategoryListResponseDTO">>, ProductCategoryList>,
  Fits<Served<ApiSchema<"StoreResponseDTO">>, StoreDiscountSettings>,
  // El motor de sync del core, con el que el teléfono envía y baja (M3).
  Fits<Served<ApiSchema<"SyncPullChangeDTO">>, SyncPullChange>,
  Fits<Served<ApiSchema<"SyncPushResponseDTO">>, SyncPushResponse>,
];
