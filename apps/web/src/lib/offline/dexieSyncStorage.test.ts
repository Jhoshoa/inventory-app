import "fake-indexeddb/auto";
import { defineSyncContract } from "@inventory/core/sync/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { getOfflineDb, resetOfflineDbForTests, setOfflineScope } from "./db";
import { dexieSyncStorage } from "./dexieSyncStorage";

// La misma batería del motor que corre el core en memoria, con la base real de la web.
defineSyncContract({ describe, it, beforeEach, expect }, "Dexie", async () => {
  resetOfflineDbForTests();
  setOfflineScope({ storeId: "store-a", userId: "user-1" });
  const db = getOfflineDb();
  await Promise.all([db.products.clear(), db.pendingSales.clear(), db.meta.clear()]);
  return {
    storage: dexieSyncStorage(async () => db),
    setScope: () => {},
  };
});
