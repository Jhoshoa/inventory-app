import { initialCartState, posCartReducer, type CartItem, type PosCartAction, type PosProduct } from "@inventory/core/pos";
import { create } from "zustand";
import type { CatalogProduct } from "@/data/db/catalogRepository";

interface CartState {
  items: CartItem[];
  dispatch: (action: PosCartAction) => void;
}

/**
 * La venta actual, compartida entre Vender, Escanear y Cobrar. Las reglas (no pasar del
 * stock, cantidades, vaciar, deshacer) son las del core: las mismas de la web.
 */
export const usePosCart = create<CartState>((set) => ({
  items: initialCartState.items,
  dispatch: (action) => set((state) => posCartReducer({ items: state.items }, action)),
}));

/** Producto del catálogo del teléfono → producto de Vender (precio con descuento ya recalculado). */
export function toPosProduct(product: CatalogProduct): PosProduct {
  return {
    id: product.id,
    name: product.name,
    price: product.price,
    stock: product.stock,
    unit: product.unit,
    qr_code: product.qrCode,
    discount_type: product.discountType,
    discount_value: product.discountValue,
    effective_price: product.effectivePrice,
    locations: product.locations.map((location) => ({
      label: location.label,
      kind: location.kind === "storage" ? "storage" : "display",
    })),
  };
}

/** Total que se ve antes de cobrar: con el descuento de cada producto (la API calcula el real). */
export function cartSummary(items: CartItem[]) {
  const units = items.reduce((count, item) => count + item.quantity, 0);
  const subtotal = items.reduce((total, item) => total + Number(item.product.price) * item.quantity, 0);
  const total = items.reduce((sum, item) => sum + Number(item.product.effective_price) * item.quantity, 0);
  return { units, subtotal, discount: Math.max(subtotal - total, 0), total: Math.max(total, 0) };
}
