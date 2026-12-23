import { describe, expect, it, vi } from "vitest";
import { pwaRuntimeCaching } from "./runtimeCaching";

const ORIGIN = "https://tutiendamiga.digital";

function ruleFor(href: string, init: { destination?: string; mode?: string } = {}) {
  const url = new URL(href, ORIGIN);
  const request = { destination: init.destination ?? "", mode: init.mode ?? "cors" } as Request;
  const match = { url, request, sameOrigin: url.origin === ORIGIN };
  return pwaRuntimeCaching.find((rule) => rule.urlPattern(match));
}

describe("service worker caching", () => {
  it("leaves Cloudinary images (and any other domain) to the browser", () => {
    expect(
      ruleFor("https://res.cloudinary.com/demo/image/upload/v1/products/a.jpg", { destination: "image", mode: "no-cors" }),
    ).toBeUndefined();
  });

  it("never caches the public catalog, so prices and stock are always fresh", () => {
    expect(ruleFor("/t/tienda-pau", { mode: "navigate" })).toBeUndefined();
    expect(ruleFor("/t/tienda-pau/producto/123", { mode: "navigate" })).toBeUndefined();
    // Datos de navegacion de Next (RSC) del catalogo tampoco.
    expect(ruleFor("/t/tienda-pau?q=leche&_rsc=abc")).toBeUndefined();
  });

  it("never caches Auth links (email confirmation, Google), they are one-use redirects", () => {
    expect(ruleFor("/auth/v1/verify?token=abc&type=signup", { mode: "navigate" })).toBeUndefined();
    expect(ruleFor("/auth/v1/callback?code=abc", { mode: "navigate" })).toBeUndefined();
    // La pagina de la app que recibe a Google sí es una pagina normal: pasa por el
    // service worker (sin conexión muestra "Sin conexión"), pero no se guarda (solo
    // Vender se guarda en el equipo).
    expect(ruleFor("/auth/callback", { mode: "navigate" })?.handler).toBe("NetworkOnly");
  });

  it("keeps the API on the network", () => {
    expect(ruleFor("/api/products/pos?q=le")?.handler).toBe("NetworkOnly");
  });

  it("caches the app's static files and fonts for offline use", () => {
    expect(ruleFor("/_next/static/chunks/main-abc.js", { destination: "script" })).toMatchObject({
      handler: "CacheFirst",
      options: { cacheName: "next-static" },
    });
    expect(ruleFor("/_next/static/media/font.woff2", { destination: "font" })?.handler).toBe("CacheFirst");
  });

  it("serves Vender network first, with a bounded cache", () => {
    const rule = ruleFor("/dashboard/pos", { mode: "navigate" });
    expect(rule?.handler).toBe("NetworkFirst");
    expect(rule?.options?.expiration?.maxEntries).toBeGreaterThan(0);
  });

  it("does not keep other panel pages on the device (they have totals and would be stale)", () => {
    for (const path of ["/dashboard", "/dashboard/sales", "/dashboard/reports", "/dashboard/settings"]) {
      const rule = ruleFor(path, { mode: "navigate" });
      expect(rule?.handler).toBe("NetworkOnly");
      expect(rule?.options?.plugins?.[0]?.handlerDidError).toBeTypeOf("function");
    }
  });

  it("does not use the old catch-all cache", () => {
    expect(pwaRuntimeCaching.some((rule) => rule.options?.cacheName === "app-shell")).toBe(false);
  });

  it("every rule that can fail offline brings its own 'Sin conexión' fallback", async () => {
    const fallback = vi.fn(async () => new Response("offline page"));
    vi.stubGlobal("fallback", fallback);
    try {
      for (const rule of pwaRuntimeCaching.filter((item) => item.options)) {
        const plugin = rule.options?.plugins?.[0];
        expect(plugin, String(rule.urlPattern)).toBeDefined();
        const request = new Request("http://localhost/dashboard/sales");
        expect(await (await plugin!.handlerDidError({ request })).text()).toBe("offline page");
        expect(fallback).toHaveBeenLastCalledWith(request);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
