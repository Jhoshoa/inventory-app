// Codigo propio que next-pwa agrega al service worker.

// La version anterior guardaba todo (imagenes de Cloudinary, paginas del
// catalogo) en la cache "app-shell", sin limite. Al activarse esta version se
// borra, para liberar el espacio en los celulares que ya la tenian.
const OBSOLETE_CACHES = ["app-shell"];

// Tipos minimos: los de "webworker" chocan con los del navegador en el mismo proyecto.
const worker = self as unknown as {
  addEventListener(type: "activate", listener: (event: { waitUntil(promise: Promise<unknown>): void }) => void): void;
};

// Solo Vender se guarda para abrir sin conexión (src/lib/pwa/offlinePages.ts). Las demás
// páginas que guardaba la versión anterior (Inicio, Ventas, Reportes: con totales) se
// borran al activarse esta. Copia de OFFLINE_PAGES: este archivo no importa de src/.
const PAGES_CACHE = "pages";
const OFFLINE_PAGES = ["/dashboard/pos"];

async function prunePages(): Promise<void> {
  if (!(await caches.has(PAGES_CACHE))) return;
  const cache = await caches.open(PAGES_CACHE);
  const requests = await cache.keys();
  await Promise.all(
    requests
      .filter((request) => !OFFLINE_PAGES.includes(new URL(request.url).pathname))
      .map((request) => cache.delete(request)),
  );
}

worker.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([...OBSOLETE_CACHES.map((name) => caches.delete(name)), prunePages().catch(() => undefined)]),
  );
});

export {};
