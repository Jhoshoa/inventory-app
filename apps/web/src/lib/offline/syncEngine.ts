import { createSyncEngine } from "@inventory/core/sync";
import { getDeviceId } from "./deviceId";
import { getOfflineScope } from "./db";
import { dexieSyncStorage } from "./dexieSyncStorage";
import { fetchSyncTransport } from "./syncTransport";
import { randomUuid } from "./uuid";

// El motor vive en @inventory/core (plan móvil C3); la web le pone Dexie y su proxy.
// Uno solo por pestaña: así una descarga y un envío a la vez, como siempre.
const engine = createSyncEngine({
  storage: dexieSyncStorage(),
  transport: fetchSyncTransport,
  getScope: getOfflineScope,
  getDeviceId,
  newId: randomUuid,
});

export const {
  pullCatalog,
  seedCatalogIfEmpty,
  queueSale,
  flushPendingSales,
  runFullSync,
  countUnsentSales,
  listConflictedSales,
  retryPendingSale,
  discardPendingSale,
} = engine;

export { BRANCH_GONE_MESSAGE, HELD_SALE_MESSAGE } from "@inventory/core/sync";
export type { FlushResult, QueueSaleInput, UnsentSales } from "@inventory/core/sync";
// Viven en packages/core (plan móvil): el catálogo del móvil calcula igual.
export { computeEffectivePrice, isDiscountExpired } from "@inventory/core/pos";
