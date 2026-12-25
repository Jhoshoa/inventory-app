import { Redirect, Stack } from "expo-router";
import { useSession } from "@/session/sessionStore";
import { theme } from "@/ui";

export default function AuthLayout() {
  const status = useSession((state) => state.status);
  if (status === "signedIn") return <Redirect href="/(app)/(tabs)" />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.app.background } }} />;
}
