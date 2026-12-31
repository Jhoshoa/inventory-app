import { Download } from "lucide-react-native";
import { Linking, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ANDROID_PACKAGE, APP_VERSION } from "@/config/env";
import { AppText, Button, theme } from "@/ui";

/** La ficha de la app: la app de Play Store si está; si no, la página web de Google Play. */
export async function openStoreListing(): Promise<void> {
  const app = `market://details?id=${ANDROID_PACKAGE}`;
  const web = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;
  try {
    await Linking.openURL(app);
  } catch {
    await Linking.openURL(web).catch(() => undefined);
  }
}

/**
 * La API pidió una versión más nueva (426, `MOBILE_MIN_VERSION`). Se muestra en lugar de
 * toda la app, también antes de entrar. Las ventas guardadas en el teléfono no se borran:
 * se envían en cuanto la persona actualiza.
 */
export function UpdateRequiredScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.icon}>
        <Download size={28} color={theme.colors.brand[600]} />
      </View>
      <AppText variant="title" style={styles.center} accessibilityRole="header">
        Actualiza la app
      </AppText>
      <AppText variant="body" tone="muted" style={styles.center}>
        Hay una versión nueva con cambios necesarios para seguir usando tu tienda.
      </AppText>
      <AppText variant="body" tone="muted" style={styles.center}>
        Tus ventas guardadas en el teléfono no se pierden: se envían al actualizar.
      </AppText>
      <Button title="Actualizar en Google Play" onPress={() => void openStoreListing()} testID="update-open-store" />
      <AppText variant="caption">Tienes la versión {APP_VERSION}.</AppText>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.space.md, padding: theme.space.xl, backgroundColor: theme.colors.app.background },
  icon: { width: 64, height: 64, borderRadius: 32, backgroundColor: theme.colors.brand[50], alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
});
