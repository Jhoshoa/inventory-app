import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { addSession } from "./helpers";

/**
 * Vender sin conexión (src/lib/pwa/offlinePages.ts): se entra como siempre (Inicio →
 * menú → Vender, sin carga completa de Vender), se corta internet y se recarga o se reabre.
 * Corre contra el build de producción (en `next dev` no hay service worker).
 */
test.skip(!process.env.CI, "el service worker solo existe en el build de producción (CI)");

const POS = "/dashboard/pos";

async function savedPos(page: Page) {
  return page.evaluate(async (path) => {
    if (!(await caches.has("pages"))) return null;
    const response = await (await caches.open("pages")).match(new URL(path, location.origin).href, { ignoreVary: true });
    return response ? response.text() : null;
  }, POS);
}

async function savedPaths(page: Page) {
  return page.evaluate(async () => {
    if (!(await caches.has("pages"))) return [];
    const keys = await (await caches.open("pages")).keys();
    return keys.map((request) => new URL(request.url).pathname);
  });
}

/** Sin internet de verdad: también para el service worker (ver playwright.config.ts). */
async function goOffline(context: BrowserContext) {
  await context.route("**/*", (route) => route.abort("internetdisconnected"));
  await context.setOffline(true);
}

async function openAppAndWaitForVender(page: Page) {
  await page.goto("/dashboard");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => savedPos(page), { timeout: 20_000 }).not.toBeNull();
}

test("the built service worker does not call compiler helpers it does not have", () => {
  // Next compila next.config.ts con SWC; una función async de una regla de cache
  // termina usando _async_to_generator, que no existe en sw.js, y la página
  // "Sin conexión" fallaba (ver offlineFallback en src/lib/pwa/runtimeCaching.ts).
  const worker = readFileSync("public/sw.js", "utf8");
  expect(worker).toContain("handlerDidError");
  expect(worker).not.toMatch(/\b_(async_to_generator|ts_generator|type_of|object_spread|sliced_to_array)\(/);
});

test.describe("Vender sin conexión", () => {
  test.beforeEach(async ({ context }) => {
    await addSession(context);
  });

  test("Vender opens without internet after entering from the menu", async ({ context, page }) => {
    await openAppAndWaitForVender(page);
    await page.getByRole("link", { name: /^Vender/ }).first().click();
    await expect(page).toHaveURL(/\/dashboard\/pos/);

    await goOffline(context);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Vender", exact: true })).toBeVisible();
    await expect(page.getByPlaceholder("Buscar o escanear")).toBeVisible();
    await expect(page.getByText("No se pudo cargar esta página")).toHaveCount(0);
  });

  test("the saved page carries no credentials and nothing else is kept on the device", async ({ page }) => {
    await openAppAndWaitForVender(page);
    const html = (await savedPos(page)) ?? "";
    expect(html).toContain("Vender");
    // La cookie de sesión es httpOnly: no debe aparecer en el HTML guardado.
    expect(html).not.toContain("test-token");
    expect(html).not.toMatch(/inventory_access_token|refresh_token|access_token|Bearer /i);

    // Otras páginas abiertas con carga completa (con totales) no se guardan.
    await page.goto("/dashboard/sales");
    await page.goto("/dashboard/reports");
    expect(await savedPaths(page)).toEqual([POS]);
  });

  test("offline, the app opened on Inicio goes to Vender, and other pages offer it", async ({ context, page }) => {
    await openAppAndWaitForVender(page);
    await goOffline(context);

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard\/pos/);
    await expect(page.getByRole("heading", { name: "Vender", exact: true })).toBeVisible();

    await page.goto("/dashboard/sales");
    await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await page.getByRole("link", { name: "Ir a Vender" }).click();
    await expect(page.getByRole("heading", { name: "Vender", exact: true })).toBeVisible();
  });

  test("logging out removes the saved page from the device", async ({ page }) => {
    await openAppAndWaitForVender(page);
    await page.goto("/dashboard/mas");
    await page.getByRole("button", { name: /Cerrar sesión/ }).first().click();
    await expect(page).toHaveURL(/\/login/);
    expect(await savedPos(page)).toBeNull();
  });
});
