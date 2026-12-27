import { ChevronRight } from "lucide-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

/** Fila de lista (productos, ventas, ajustes). Memorizada: las listas largas no se redibujan enteras. */
export const ListRow = memo(function ListRow({
  title,
  subtitle,
  right,
  left,
  onPress,
  accessibilityLabel,
  testID,
  subtitleLines = 1,
}: {
  title: string;
  subtitle?: string | null;
  /** Líneas del subtítulo antes de cortarlo con "…" (1 por defecto). */
  subtitleLines?: number;
  right?: ReactNode;
  left?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const body = (
    <>
      {left}
      <View style={styles.text}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" numberOfLines={subtitleLines}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
      {onPress ? <ChevronRight size={18} color={theme.colors.text.disabled} /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.row} accessible accessibilityLabel={accessibilityLabel} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      android_ripple={{ color: theme.colors.brand[50] }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    backgroundColor: theme.colors.app.surface,
  },
  pressed: { backgroundColor: theme.colors.app.surfaceMuted },
  text: { flex: 1, gap: 2 },
  right: { alignItems: "flex-end", gap: 4 },
});

export function Separator() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.colors.app.border, marginLeft: theme.space.lg }} />;
}
