import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const palette: Record<Variant, { bg: string; pressed: string; border: string; text: "inverse" | "strong" | "brand" | "danger" }> = {
  primary: { bg: theme.colors.brand[600], pressed: theme.colors.brand[700], border: theme.colors.brand[600], text: "inverse" },
  secondary: { bg: theme.colors.app.surface, pressed: theme.colors.app.surfaceMuted, border: theme.colors.app.borderStrong, text: "strong" },
  ghost: { bg: "transparent", pressed: theme.colors.brand[50], border: "transparent", text: "brand" },
  danger: { bg: theme.colors.app.surface, pressed: theme.colors.status.dangerBg, border: theme.colors.status.dangerBorder, text: "danger" },
};

/**
 * Botón con área táctil de 48 pt, estado de carga (se desactiva para no mandar dos veces)
 * y estado para lectores de pantalla.
 */
export function Button({
  title,
  onPress,
  variant = "primary",
  loading = false,
  disabled = false,
  icon,
  style,
  accessibilityHint,
  testID,
}: {
  title: string;
  onPress?: PressableProps["onPress"];
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  testID?: string;
}) {
  const colors = palette[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: pressed ? colors.pressed : colors.bg, borderColor: colors.border, opacity: disabled && !loading ? 0.5 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === "primary" ? theme.colors.text.inverse : theme.colors.brand[600]} />
      ) : (
        <View style={styles.content}>
          {icon}
          <AppText variant="bodyStrong" tone={colors.text} numberOfLines={1}>
            {title}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: theme.controlHeight,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    paddingHorizontal: theme.space.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
});
