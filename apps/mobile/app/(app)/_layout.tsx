import { Redirect, Stack } from "expo-router";
import { UpdateRequiredScreen } from "@/features/settings/UpdateRequiredScreen";
import { useSyncTriggers } from "@/features/sync/useSyncTriggers";
import { useSession } from "@/session/sessionStore";
import { theme } from "@/ui";

/** Todo lo que necesita sesión. Sin sesión se vuelve a "Entrar". */
export default function AppLayout() {
  const status = useSession((state) => state.status);
  const updateRequired = useSession((state) => state.updateRequired);
  useSyncTriggers();

  if (status !== "signedIn") return <Redirect href="/entrar" />;
  if (updateRequired) return <UpdateRequiredScreen />;
  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: theme.colors.app.background },
        headerTitleStyle: { fontFamily: theme.fonts.bold, color: theme.colors.text.strong },
        headerTintColor: theme.colors.brand[700],
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: theme.colors.app.background },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="productos/[id]" options={{ title: "Producto" }} />
    </Stack>
  );
}
