import { ChevronRight } from "lucide-react-native";
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import { AppText, theme } from "@/ui";

/** Una fila de las hojas "⋯" (Más acciones de Productos y del detalle): título, pista y flecha. */
export function ActionRow({
  title,
  hint,
  onPress,
  disabled = false,
  loading = false,
  first = false,
  danger = false,
  testID,
}: {
  title: string;
  hint: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  first?: boolean;
  /** Acción que borra (en rojo, como en la web). */
  danger?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${hint}`}
      accessibilityState={{ disabled, busy: loading }}
      style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.pressed, disabled && !loading && styles.disabled]}
      testID={testID}
    >
      <AppText variant="bodyStrong" tone={danger ? "danger" : undefined} style={styles.flex}>
        {title}
      </AppText>
      {loading ? <ActivityIndicator color={theme.colors.brand[600]} /> : <AppText variant="caption">{hint}</AppText>}
      <ChevronRight size={16} color={theme.colors.text.disabled} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.sm, minHeight: 52 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.app.border },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
  flex: { flex: 1 },
});
