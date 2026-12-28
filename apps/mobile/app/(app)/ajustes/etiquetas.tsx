import { useLocalSearchParams } from "expo-router";
import { LabelsScreen } from "@/features/catalog-settings/LabelsScreen";

export default function Route() {
  const { producto } = useLocalSearchParams<{ producto?: string }>();
  return <LabelsScreen productId={producto} />;
}
