import { useLocalSearchParams } from "expo-router";
import { ProductFormGate } from "@/features/products/ProductFormGate";

/**
 * `?codigo=` llega desde Productos al escanear un código que no está en el catálogo;
 * `?duplicar=` desde "Duplicar" en el detalle de un producto.
 */
export default function NewProductRoute() {
  const { codigo, duplicar } = useLocalSearchParams<{ codigo?: string; duplicar?: string }>();
  return <ProductFormGate initialCode={codigo} duplicateId={duplicar} />;
}
