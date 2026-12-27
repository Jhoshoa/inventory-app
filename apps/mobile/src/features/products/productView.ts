import type { Product } from "@inventory/core/products";
import type { CatalogProduct } from "@/data/db/catalogRepository";

/**
 * El producto de la API con la forma del catálogo del teléfono: el detalle se dibuja igual
 * con uno u otro (con red, lo del servidor; sin red, lo guardado en el teléfono).
 */
export function fromApiProduct(product: Product): CatalogProduct {
  return {
    id: product.id,
    name: product.name,
    price: product.price,
    effectivePrice: product.effective_price,
    discountType: product.discount_type,
    discountValue: product.discount_value,
    discountEndsAt: product.discount_ends_at,
    stock: product.stock,
    minStock: product.min_stock,
    unit: product.unit,
    sku: product.sku,
    qrCode: product.qr_code,
    category: product.category,
    photoUrl: product.photo_url,
    locations: (product.locations ?? []).map((location) => ({ label: location.label, kind: location.kind })),
  };
}
