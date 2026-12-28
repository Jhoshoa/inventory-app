import { useLocalSearchParams } from "expo-router";
import { ProductFormGate } from "@/features/products/ProductFormGate";

/** `?codigo=` llega desde Productos al escanear un código que no está en el catálogo. */
export default function NewProductRoute() {
  const { codigo } = useLocalSearchParams<{ codigo?: string }>();
  return <ProductFormGate initialCode={codigo} />;
}
