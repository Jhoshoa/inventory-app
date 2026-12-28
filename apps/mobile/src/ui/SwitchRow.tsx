import { Pressable, StyleSheet, Switch, View } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

/** Fila con interruptor: toda la fila se toca, y el lector de pantalla la anuncia como switch. */
export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  disabled = false,
  testID,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={() => !disabled && onChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={styles.row}
      testID={testID}
    >
      <View style={styles.text}>
        <AppText variant="bodyStrong">{label}</AppText>
        {hint ? <AppText variant="caption">{hint}</AppText> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: theme.colors.brand[600], false: theme.colors.app.borderStrong }}
        thumbColor={theme.colors.app.surface}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.md, minHeight: 48, paddingVertical: theme.space.xs },
  text: { flex: 1, gap: 2 },
});
