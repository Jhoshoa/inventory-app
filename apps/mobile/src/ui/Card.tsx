import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { theme } from "./theme";

export function Card({
  children,
  style,
  padded = true,
  testID,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  testID?: string;
}) {
  return (
    <View style={[styles.card, padded ? styles.padded : styles.clip, style]} testID={testID}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.app.surface,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
  },
  padded: { padding: theme.space.lg },
  // Sin relleno, las filas de adentro llegan al borde: se recortan a las esquinas redondeadas.
  clip: { overflow: "hidden" },
});
