import type { PublicPickupBranch, PublicStorefront } from "./types";

/**
 * Dónde recoge el cliente (Fase 3d, plan §6.9). Solo cuando la tienda ofrece 2 o más
 * sucursales (Multi-sucursal); si no, `null` y el catálogo es el de siempre. La elección se
 * guarda en una cookie por catálogo: los enlaces, la búsqueda y las páginas no cambian.
 */
export interface Pickup {
  branches: PublicPickupBranch[];
  chosen: PublicPickupBranch;
}

export function pickupCookieName(slug: string) {
  return `sf_pickup_${slug.replace(/[^a-z0-9-]/gi, "")}`;
}

/** La elegida si sigue disponible; si no (o nunca eligió), la primera (la Principal). */
export function pickupOf(store: Pick<PublicStorefront, "pickup_branches">, chosenId: string | undefined): Pickup | null {
  const branches = store.pickup_branches ?? [];
  if (branches.length < 2) return null;
  return { branches, chosen: branches.find((branch) => branch.id === chosenId) ?? branches[0] };
}
