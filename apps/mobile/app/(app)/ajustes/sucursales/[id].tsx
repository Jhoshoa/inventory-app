import { useLocalSearchParams } from "expo-router";
import { BranchFormScreen } from "@/features/team/BranchFormScreen";

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BranchFormScreen branchId={id} />;
}
