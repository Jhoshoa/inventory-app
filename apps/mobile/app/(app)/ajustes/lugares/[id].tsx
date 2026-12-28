import { useLocalSearchParams } from "expo-router";
import { LocationFormScreen } from "@/features/catalog-settings/LocationFormScreen";

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LocationFormScreen locationId={id} />;
}
