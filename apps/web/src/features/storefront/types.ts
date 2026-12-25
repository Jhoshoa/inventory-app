import type { StorefrontSettings } from "./settings";

export interface PublicStorefront {
  name: string;
  tier: string;
  logo_url: string | null;
  banner_url: string | null;
  color_primary: string | null;
  color_secondary: string | null;
  description: string | null;
  whatsapp: string | null;
  payment_qr_url: string | null;
  payment_instructions: string | null;
  timezone: string;
  /** Plan Internacional: moneda, formato y prefijo de la tienda (faltan en una API anterior = Bolivia). */
  currency?: string;
  locale?: string;
  phone_prefix?: string;
  settings: StorefrontSettings;
  /** Fase 3d: dónde se puede recoger; vacía con una sola sucursal. */
  pickup_branches?: PublicPickupBranch[];
}

export interface PublicPickupBranch {
  id: string;
  name: string;
  address: string | null;
}

export interface PublicStorefrontProduct {
  id: string;
  name: string;
  price: string;
  unit: string;
  photo_url: string | null;
  available: boolean;
  low_stock: boolean;
  category: string | null;
  category_id: string | null;
  discount_type: "percentage" | "fixed" | null;
  discount_value: string;
  /** Hasta cuando vale el descuento; null = sin vencimiento. */
  discount_ends_at?: string | null;
  effective_price: string;
}

export interface PublicStorefrontProductList {
  items: PublicStorefrontProduct[];
  total: number;
  limit: number;
  offset: number;
}

export interface PublicStorefrontFeatured {
  items: PublicStorefrontProduct[];
  /** "manual": los eligio la tienda. "on_sale": productos en oferta. */
  source: "manual" | "on_sale";
}

export interface PublicStorefrontCategory {
  id: string;
  name: string;
  product_count: number;
}
