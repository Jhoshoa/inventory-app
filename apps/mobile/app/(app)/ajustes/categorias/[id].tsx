import { useLocalSearchParams } from "expo-router";
import { CategoryFormScreen } from "@/features/catalog-settings/CategoryFormScreen";

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CategoryFormScreen categoryId={id} />;
}
