import { X } from "lucide-react-native";
import { useContext, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { AppText } from "./AppText";
import { theme } from "./theme";

/**
 * Hoja que sube desde abajo (como los modales "sheet" de la web): para crear algo sin salir
 * de la pantalla, por ejemplo una categoría desde el formulario del producto.
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
  testID,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  testID?: string;
}) {
  // Sin proveedor (tests) se toma 0: la hoja no debe romper la pantalla que la usa.
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* En Android la ventana del modal ya se achica con el teclado: restarlo otra vez cortaba la hoja. */}
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Cerrar" accessibilityRole="button" />
        <View style={[styles.sheet, { paddingBottom: Math.max(bottomInset, theme.space.lg) }]} testID={testID} accessibilityViewIsModal>
          <View style={styles.header}>
            <View style={styles.flex}>
              <AppText variant="heading">{title}</AppText>
              {subtitle ? <AppText variant="caption">{subtitle}</AppText> : null}
            </View>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Cerrar" style={styles.close}>
              <X size={22} color={theme.colors.text.muted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.body}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  flex: { flex: 1, gap: 2 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(16,24,40,0.45)" },
  sheet: {
    maxHeight: "90%",
    backgroundColor: theme.colors.app.surface,
    borderTopLeftRadius: theme.radius.card + 4,
    borderTopRightRadius: theme.radius.card + 4,
    paddingTop: theme.space.lg,
  },
  header: { flexDirection: "row", alignItems: "flex-start", gap: theme.space.md, paddingHorizontal: theme.space.lg },
  close: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  // Con el teclado abierto la hoja se achica: el contenido se desplaza en vez de cortarse.
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { padding: theme.space.lg, gap: theme.space.md },
});
