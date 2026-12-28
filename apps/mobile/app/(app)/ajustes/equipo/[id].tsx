import { useLocalSearchParams } from "expo-router";
import { MemberBranchesScreen } from "@/features/team/MemberBranchesScreen";

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MemberBranchesScreen userId={id} />;
}
