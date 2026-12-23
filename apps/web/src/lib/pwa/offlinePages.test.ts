import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeCacheStorage } from "@/test/fakeCaches";
import { invalidateOfflinePages, OFFLINE_PAGES, REFRESH_MS, warmOfflinePages } from "./offlinePages";
import { PAGES_CACHE, pwaRuntimeCaching } from "./runtimeCaching";

const POS = `${window.location.origin}/dashboard/pos`;

function htmlResponse(path = "/dashboard/pos", init: { status?: number; redirected?: boolean; type?: string } = {}) {
  const response = new Response("<html><body>Vender</body></html>", {
    status: init.status ?? 200,
    headers: { "content-type": init.type ?? "text/html; charset=utf-8" },
  });
  Object.defineProperty(response, "url", { value: `${window.location.origin}${path}` });
  Object.defineProperty(response, "redirected", { value: init.redirected ?? false });
  return response;
}

let storage: FakeCacheStorage;
let fetchMock: ReturnType<typeof vi.fn>;

function setConnection(value: { saveData?: boolean; effectiveType?: string } | undefined) {
  Object.defineProperty(navigator, "connection", { value, configurable: true });
}

beforeEach(() => {
  storage = new FakeCacheStorage();
  vi.stubGlobal("caches", storage);
  fetchMock = vi.fn(async () => htmlResponse());
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  Object.defineProperty(navigator, "serviceWorker", { value: { controller: {} }, configurable: true });
  setConnection(undefined);
  localStorage.clear();
  invalidateOfflinePages();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function saved() {
  return (await (await storage.open(PAGES_CACHE)).match(POS)) !== undefined;
}

describe("Vender guardado para abrir sin conexión", () => {
  it("saves only Vender, with the session cookie and at low priority", async () => {
    expect(await warmOfflinePages("user-1")).toEqual(["/dashboard/pos"]);
    expect(await saved()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/dashboard/pos");
    expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", priority: "low" });
  });

  it("does not repeat the download for the same person before the refresh time", async () => {
    const now = Date.now();
    await warmOfflinePages("user-1", now);
    await warmOfflinePages("user-1", now + 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pasado el tiempo, se refresca la copia.
    await warmOfflinePages("user-1", now + REFRESH_MS + 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("downloads again for another person or if the saved copy is gone", async () => {
    const now = Date.now();
    await warmOfflinePages("user-1", now);
    await warmOfflinePages("user-2", now + 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await storage.delete(PAGES_CACHE);
    await warmOfflinePages("user-2", now + 2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["offline", () => Object.defineProperty(navigator, "onLine", { value: false, configurable: true })],
    ["no service worker yet", () => Object.defineProperty(navigator, "serviceWorker", { value: { controller: null }, configurable: true })],
    ["data saver", () => setConnection({ saveData: true })],
    ["2G", () => setConnection({ effectiveType: "2g" })],
  ])("does nothing when %s", async (_case, arrange) => {
    arrange();
    expect(await warmOfflinePages("user-1")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a redirect to login (expired session)", htmlResponse("/login", { redirected: true })],
    ["an error page", htmlResponse("/dashboard/pos", { status: 500 })],
    ["something that is not a page", htmlResponse("/dashboard/pos", { type: "application/json" })],
  ])("never saves %s", async (_case, response) => {
    fetchMock.mockResolvedValueOnce(response);
    expect(await warmOfflinePages("user-1")).toEqual([]);
    expect(await saved()).toBe(false);
  });

  it("a download in progress does not write after the device data was cleared (logout)", async () => {
    let release!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)));
    const warming = warmOfflinePages("user-1");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    invalidateOfflinePages();
    release(htmlResponse());
    expect(await warming).toEqual([]);
    expect(await saved()).toBe(false);
  });

  it("the service worker keeps on the device exactly the pages listed here", async () => {
    const navigate = (path: string) => {
      const url = new URL(path, window.location.origin);
      return pwaRuntimeCaching.find((rule) =>
        rule.urlPattern({ url, request: { mode: "navigate", destination: "document" } as Request, sameOrigin: true }),
      );
    };
    for (const path of OFFLINE_PAGES) {
      expect(navigate(path)?.options?.cacheName).toBe(PAGES_CACHE);
    }
    for (const path of ["/dashboard", "/dashboard/sales", "/dashboard/reports", "/dashboard/products"]) {
      expect(navigate(path)?.handler).toBe("NetworkOnly");
    }
    const { readFileSync } = await import("node:fs");
    const worker = readFileSync(`${process.cwd()}/worker/index.ts`, "utf8");
    expect(worker).toContain(`const OFFLINE_PAGES = ${JSON.stringify([...OFFLINE_PAGES])};`);
  });
});
