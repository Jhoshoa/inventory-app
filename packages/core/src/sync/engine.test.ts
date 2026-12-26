import { beforeEach, describe, expect, it } from "vitest";
import { createMemorySyncStorage } from "./memory";
import { defineSyncContract } from "./contract";

defineSyncContract({ describe, it, beforeEach, expect }, "memoria", async () => ({
  storage: createMemorySyncStorage(),
  setScope: () => {},
}));
