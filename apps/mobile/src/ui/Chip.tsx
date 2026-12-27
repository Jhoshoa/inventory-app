import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

/** Botón redondeado para opciones rápidas (montos, razones, unidades). Mínimo 44 px de alto. */
export function Chip({
  label,
  active,
  onPress,
  radio = false,
  testID,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  /** true dentro de un grupo de opciones excluyentes (lector de pantalla: "seleccionado"). */
  radio?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole={radio ? "radio" : "button"}
      accessibilityState={radio ? { checked: active } : { selected: active }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.chip, active && styles.active, pressed && styles.pressed]}
    >
      <AppText variant="bodyStrong" tone={active ? "inverse" : "strong"}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Fila de chips que salta de línea. */
export function ChipRow({ children, style, label, radio }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; label?: string; radio?: boolean }) {
  return (
    <View style={[styles.row, style]} accessibilityLabel={label} accessibilityRole={radio ? "radiogroup" : undefined}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: theme.space.lg,
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  active: { backgroundColor: theme.colors.brand[600], borderColor: theme.colors.brand[600] },
  pressed: { opacity: 0.7 },
});
