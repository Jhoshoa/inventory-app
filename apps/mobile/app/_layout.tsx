import { ArchivoBlack_400Regular } from "@expo-google-fonts/archivo-black";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold, useFonts } from "@expo-google-fonts/inter";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { queryClient, watchAppFocus } from "@/data/queryClient";
import { UpdateRequiredScreen } from "@/features/settings/UpdateRequiredScreen";
import { restoreSession } from "@/session/auth";
import { useSession } from "@/session/sessionStore";
import { AppText, Button, theme } from "@/ui";

void SplashScreen.preventAutoHideAsync();

/** Raíz: fuentes, sesión guardada y proveedores. El splash queda hasta saber a dónde ir. */
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    ArchivoBlack_400Regular,
  });
  const [sessionReady, setSessionReady] = useState(false);
  // La API pidió actualizar (426): en cualquier pantalla, también en "Entrar".
  const updateRequired = useSession((state) => state.updateRequired);

  useEffect(() => watchAppFocus(), []);
  useEffect(() => {
    void restoreSession().finally(() => setSessionReady(true));
  }, []);

  const ready = (fontsLoaded || !!fontError) && sessionReady;
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          {updateRequired ? (
            <UpdateRequiredScreen />
          ) : (
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.app.background } }} />
          )}
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Si una pantalla falla, se ve esto en vez de cerrar la app (ARQUITECTURA.md §2.7). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.error}>
      <AppText variant="title">Algo salió mal</AppText>
      <AppText variant="body" tone="muted" style={styles.center}>
        Esta pantalla tuvo un problema. Tus datos están a salvo.
      </AppText>
      {__DEV__ ? (
        <AppText variant="caption" tone="danger" style={styles.center}>
          {error.message}
        </AppText>
      ) : null}
      <Button title="Reintentar" onPress={retry} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.app.background },
  error: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.space.md, padding: theme.space.xl, backgroundColor: theme.colors.app.background },
  center: { textAlign: "center" },
  button: { alignSelf: "stretch", marginTop: theme.space.md },
});
