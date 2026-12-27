import { toPosOrder } from "@inventory/core/orders/list";
import type { StorefrontRequestResponse } from "@inventory/core/orders/types";
import { resolveOrderItems } from "@inventory/core/pos/order";
import type { PosProduct } from "@inventory/core/pos";
import { create } from "zustand";
import { openCatalog, type Scope } from "@/data/db/database";
import { useSession } from "@/session/sessionStore";
import { toPosProduct, usePosCart } from "./cartStore";

// "Cobrar en Vender" (plan móvil M6.1, como la web): el pedido de la vitrina llena el
// carrito con los productos del catálogo del teléfono; Cobrar escribe el cliente y, al
// terminar, ofrece cerrar el pedido.

export interface ChargingOrder {
  id: string;
  customerName: string;
}

interface OrderState {
  order: ChargingOrder | null;
  set: (order: ChargingOrder | null) => void;
}

export const usePosOrder = create<OrderState>((set) => ({
  order: null,
  set: (order) => set({ order }),
}));

/**
 * Arma la venta del pedido: borrados o sin stock no entran y, si hay menos, entra lo que
 * hay (reglas del core). Reemplaza lo que hubiera en el carrito. Devuelve los avisos.
 */
export async function chargeOrder(request: StorefrontRequestResponse, scope: Scope): Promise<{ added: number; notes: string[] }> {
  const order = toPosOrder(request);
  const catalog = await openCatalog(scope);
  const products = new Map<string, PosProduct | null>();
  for (const line of order.items) {
    if (!line.productId || products.has(line.productId)) continue;
    const found = await catalog.getById(line.productId);
    products.set(line.productId, found ? toPosProduct(found) : null);
  }
  const resolved = resolveOrderItems(order, products);
  // Si no entró nada, la venta que estaba en Vender queda como estaba.
  if (resolved.items.length > 0) {
    usePosCart.getState().dispatch({ type: "restore", items: resolved.items });
    usePosOrder.getState().set({ id: request.id, customerName: request.customer_name });
  }
  return { added: resolved.items.length, notes: resolved.notes };
}

// Otra tienda o sucursal (Más, cerrar sesión, sesión vencida): la venta a medio armar y el
// pedido eran de la anterior (otros productos y otro stock), así que se vacían.
useSession.subscribe((state, previous) => {
  const before = previous.user;
  const now = state.user;
  if (before?.store_id === now?.store_id && before?.branch_id === now?.branch_id) return;
  if (usePosCart.getState().items.length > 0) usePosCart.getState().dispatch({ type: "clear" });
  if (usePosOrder.getState().order) usePosOrder.getState().set(null);
});
