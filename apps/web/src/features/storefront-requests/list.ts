// Las reglas de Pedidos viven en @inventory/core (plan móvil M6.1); acá queda lo de la web.
export * from "@inventory/core/orders/list";

export function catalogUrl(slug: string, origin: string) {
  const base = (process.env.NEXT_PUBLIC_APP_URL || origin).replace(/\/+$/, "");
  return `${base}/t/${slug}`;
}
