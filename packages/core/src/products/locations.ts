/** Tipo de ubicación de un producto en la tienda. */
export type ProductLocationKind = "display" | "storage";

/** Donde esta un producto: viene junto al producto (detalle, POS, sync). */
export interface ProductLocation {
  id: string;
  label: string;
  zone: string;
  shelf: string | null;
  level: string | null;
  kind: ProductLocationKind;
}

/** Lo minimo para mostrarla (es lo que guarda el POS sin conexion). */
export type ProductLocationSummary = Pick<ProductLocation, "label" | "kind">;
