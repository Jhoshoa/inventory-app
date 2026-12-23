/** Lo que Workbox le pasa a cada regla (solo lo que usamos). */
interface RouteMatch {
  url: URL;
  request: Request;
  sameOrigin: boolean;
}

interface FallbackPlugin {
  handlerDidError: (param: { request: Request }) => Promise<Response>;
}

interface CachingRule {
  urlPattern: (match: RouteMatch) => boolean;
  handler: "NetworkOnly" | "NetworkFirst" | "CacheFirst";
  options?: {
    cacheName?: string;
    networkTimeoutSeconds?: number;
    expiration?: { maxEntries: number; maxAgeSeconds: number };
    matchOptions?: { ignoreVary?: boolean };
    plugins?: FallbackPlugin[];
  };
}

/**
 * Que guarda el service worker, y que no.
 *
 * Antes una regla /.*\/ con StaleWhileRevalidate atrapaba todo, tambien las
 * imagenes de res.cloudinary.com: el service worker las pedia con fetch(), que
 * la CSP (connect-src 'self', tambien aplicada a sw.js) bloquea, y el navegador
 * mostraba la imagen rota (NS_ERROR_INTERCEPTION_FAILED en Firefox). Ademas
 * guardaba sin limite cada imagen y cada pagina, incluido el catalogo publico,
 * que podia mostrarse con precios viejos.
 *
 * Ahora solo maneja lo propio y lo que sirve sin conexion; lo demas
 * (otros dominios, el catalogo publico, la API, los datos de navegacion de Next)
 * va directo a la red sin pasar por el.
 *
 * Las funciones se copian como texto dentro de sw.js: no pueden usar nada de
 * afuera de su propio cuerpo.
 */
/**
 * Sin red, la página "Sin conexión" (fallbacks.document en next.config.ts; self.fallback
 * la define next-pwa dentro del service worker).
 *
 * next-pwa agrega su propio plugin igual a cada regla con options, pero Next compila
 * next.config.ts con SWC y lo convierte en código que usa _async_to_generator, que no
 * existe dentro de sw.js: fallaba con ReferenceError y, sin internet, se veía el error
 * del navegador en lugar de "Sin conexión". Con este, next-pwa no agrega el suyo.
 * Función común, sin async ni desestructurar, para que SWC la deje como está.
 */
const offlineFallback: FallbackPlugin = {
  handlerDidError: function (param) {
    return (self as unknown as { fallback: (request: Request) => Promise<Response> }).fallback(param.request);
  },
};

/** Páginas guardadas para abrir sin conexión (ver src/lib/pwa/offlinePages.ts). */
export const PAGES_CACHE = "pages";

export const pwaRuntimeCaching: CachingRule[] = [
  {
    // La API nunca desde cache: el offline de datos lo maneja IndexedDB.
    urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/api/"),
    handler: "NetworkOnly",
  },
  {
    // JS/CSS de Next: su nombre cambia con cada version, se pueden guardar para siempre.
    urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/_next/static/"),
    handler: "CacheFirst",
    options: {
      cacheName: "next-static",
      expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
      plugins: [offlineFallback],
    },
  },
  {
    urlPattern: ({ request, sameOrigin }) => sameOrigin && request.destination === "font",
    handler: "CacheFirst",
    options: {
      cacheName: "fonts",
      expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
      plugins: [offlineFallback],
    },
  },
  {
    // Vender: red primero, y la última versión guardada si no hay conexión. Es la única
    // página que se guarda (lo mínimo para vender sin internet; ver offlinePages.ts).
    // Repetida en OFFLINE_PAGES y en worker/index.ts: esta función se copia como texto.
    urlPattern: ({ request, url, sameOrigin }) =>
      sameOrigin && request.mode === "navigate" && url.pathname === "/dashboard/pos",
    handler: "NetworkFirst",
    options: {
      cacheName: PAGES_CACHE,
      networkTimeoutSeconds: 4,
      expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 7 },
      // Aquí solo entran documentos completos (nunca los datos RSC de Next, que van a
      // la red), así que el "Vary: RSC, ..." de Next no tiene que separar nada: sin esto
      // la página guardada desde offlinePages.ts podía no encontrarse al navegar.
      matchOptions: { ignoreVary: true },
      plugins: [offlineFallback],
    },
  },
  {
    // Las demás páginas del panel (Inicio, Ventas, Reportes...) no se guardan: tienen
    // totales y datos que no deben quedar en el equipo, y sin internet estarían viejas.
    // Pasan por aquí solo para que, sin conexión, se vea la página "Sin conexión"
    // (offlineFallback).
    // El catálogo público (/t/...) y los enlaces de Auth (/auth/v1/...: confirmar
    // correo, Google; de un solo uso) no pasan por el service worker.
    urlPattern: ({ request, url, sameOrigin }) =>
      sameOrigin &&
      request.mode === "navigate" &&
      !url.pathname.startsWith("/t/") &&
      !url.pathname.startsWith("/auth/v1/"),
    handler: "NetworkOnly",
    options: { plugins: [offlineFallback] },
  },
];
