import { useLocalSearchParams } from "expo-router";
import { ProductFormGate } from "@/features/products/ProductFormGate";

export default function EditProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProductFormGate productId={id} />;
}
