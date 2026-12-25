import type { CartItem, PosProduct } from "./types";

// "Cobrar en Vender": un pedido de la vitrina se convierte en la venta.

export interface PosOrder {
  id: string;
  customerName: string;
  items: { productId: string | null; name: string; quantity: number }[];
}

export interface ResolvedOrder {
  items: CartItem[];
  /** Avisos para lo que no se pudo agregar tal cual. */
  notes: string[];
}

/** Arma la venta con lo que hay: borrados y sin stock no entran; si hay menos, entra lo que hay. */
export function resolveOrderItems(order: PosOrder, products: Map<string, PosProduct | null>): ResolvedOrder {
  const items: CartItem[] = [];
  const notes: string[] = [];
  for (const line of order.items) {
    const product = line.productId ? products.get(line.productId) : null;
    if (!product) {
      notes.push(`${line.name} ya no está en tu catálogo; no se agregó.`);
      continue;
    }
    if (product.stock <= 0) {
      notes.push(`${product.name} no tiene stock; no se agregó.`);
      continue;
    }
    const existing = items.find((item) => item.product.id === product.id);
    const wanted = (existing?.quantity ?? 0) + line.quantity;
    const quantity = Math.min(wanted, product.stock);
    if (quantity < wanted) notes.push(`${product.name}: pidieron ${wanted}, solo hay ${product.stock}.`);
    if (existing) existing.quantity = quantity;
    else items.push({ product, quantity });
  }
  return { items, notes };
}
