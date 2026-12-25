import { Download } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { APP_VERSION } from "@/config/env";
import { AppText, theme } from "@/ui";

/** La API pidió una versión más nueva (426, fase B1). */
export function UpdateRequiredScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.icon}>
        <Download size={28} color={theme.colors.brand[600]} />
      </View>
      <AppText variant="title" style={styles.center}>
        Actualiza la app
      </AppText>
      <AppText variant="body" tone="muted" style={styles.center}>
        Hay una versión nueva con cambios necesarios para seguir usando tu tienda. Actualízala desde la tienda de apps.
      </AppText>
      <AppText variant="caption">Tienes la versión {APP_VERSION}.</AppText>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, alignItems: "center", justifyContent: "center", gap: theme.space.md, padding: theme.space.xl, backgroundColor: theme.colors.app.background },
  icon: { width: 64, height: 64, borderRadius: 32, backgroundColor: theme.colors.brand[50], alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
});
