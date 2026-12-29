import type { TabKey } from "./TabBar";

// Dónde va la barra de abajo fuera de las pestañas (tablero P00, como la web en el celular):
// en las pantallas para mirar y moverse (Configuración, Reportes, Pedidos, Caja, el detalle de
// un producto o una venta) sí; en los pasos con un final (cobrar, escanear, crear o editar algo,
// importar, imprimir etiquetas) no, porque invita a salir a medias y perder lo escrito.

/** Las raíces de las pestañas: ahí ya está la barra de las pestañas. */
const TAB_ROOTS: Record<string, TabKey> = { "/": "index", "/productos": "productos", "/vender": "vender", "/ventas": "ventas", "/mas": "mas" };

const WITHOUT_TAB_BAR = [
  /^\/vender\/(cobrar|escanear)$/,
  /^\/productos\/(nuevo|importar)$/,
  /^\/productos\/(editar|stock)\/[^/]+$/,
  /^\/ajustes\/etiquetas$/,
  /^\/ajustes\/(categorias|sucursales)\/(nueva|[^/]+)$/,
  /^\/ajustes\/lugares\/(nuevo|[^/]+)$/,
  /^\/ajustes\/equipo\/(invitar|[^/]+)$/,
  /^\/transferencias\/(nueva|cargar)$/,
  /^\/transferencias\/editar\/[^/]+$/,
];

function clean(pathname: string) {
  const path = pathname.split("?")[0].replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

export function isTabRoot(pathname: string) {
  return clean(pathname) in TAB_ROOTS;
}

/** Si una pantalla abierta encima de las pestañas lleva la barra de abajo. */
export function showsStackTabBar(pathname: string) {
  const path = clean(pathname);
  if (path in TAB_ROOTS) return false;
  return !WITHOUT_TAB_BAR.some((pattern) => pattern.test(path));
}

/**
 * La pestaña que queda marcada (como activeMobileTab de la web): lo de productos (también
 * Categorías y Lugares, que se abren desde su ⋯) marca Productos; lo de ventas, Ventas; lo que
 * se abre desde Más (Caja, Reportes, Pedidos, Transferencias, Configuración), Más.
 */
export function activeTabFor(pathname: string): TabKey {
  const path = clean(pathname);
  if (TAB_ROOTS[path]) return TAB_ROOTS[path];
  if (/^\/productos(\/|$)/.test(path) || /^\/ajustes\/(categorias|lugares|etiquetas)(\/|$)/.test(path)) return "productos";
  if (/^\/vender(\/|$)/.test(path)) return "vender";
  if (/^\/ventas(\/|$)/.test(path) || path === "/ventas-por-revisar") return "ventas";
  return "mas";
}

/** A dónde lleva cada pestaña. */
export const TAB_HREFS = { index: "/", productos: "/productos", vender: "/vender", ventas: "/ventas", mas: "/mas" } as const;
