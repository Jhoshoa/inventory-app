import { Minus, Plus } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { theme } from "./theme";

/**
 * − cantidad +, con la cantidad escribible (para 40 unidades no hay que tocar 40 veces).
 * Lo escrito se aplica al salir del campo, siempre entre `min` y `max`.
 */
export function QuantityStepper({
  value,
  min,
  max,
  onChange,
  name,
  testID,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Para el lector de pantalla: "Uno más de Arroz". */
  name: string;
  testID?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit(text: string) {
    setDraft(null);
    const number = Number(text);
    if (!text || !Number.isFinite(number)) return;
    onChange(Math.max(min, Math.min(max, Math.trunc(number))));
  }

  return (
    <View style={styles.row}>
      <Step label={`Uno menos de ${name}`} disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} testID={testID ? `${testID}-minus` : undefined}>
        <Minus size={18} color={value <= min ? theme.colors.text.disabled : theme.colors.text.strong} />
      </Step>
      <TextInput
        accessibilityLabel={`Cantidad de ${name}`}
        value={draft ?? String(value)}
        onChangeText={(text) => setDraft(text.replace(/[^\d]/g, ""))}
        onEndEditing={(event) => commit(event.nativeEvent.text.replace(/[^\d]/g, ""))}
        onBlur={() => draft !== null && commit(draft)}
        keyboardType="number-pad"
        selectTextOnFocus
        maxLength={String(max).length}
        style={styles.input}
        testID={testID ? `${testID}-value` : undefined}
      />
      <Step label={`Uno más de ${name}`} disabled={value >= max} onPress={() => onChange(Math.min(max, value + 1))} testID={testID ? `${testID}-plus` : undefined}>
        <Plus size={18} color={value >= max ? theme.colors.text.disabled : theme.colors.text.strong} />
      </Step>
    </View>
  );
}

function Step({ label, onPress, disabled, children, testID }: { label: string; onPress: () => void; disabled: boolean; children: ReactNode; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      testID={testID}
      style={({ pressed }) => [styles.step, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.xs },
  step: {
    width: 44,
    height: 44,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.app.surface,
  },
  input: {
    minWidth: 52,
    height: 44,
    textAlign: "center",
    fontFamily: theme.fonts.bold,
    fontSize: 16,
    color: theme.colors.text.strong,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    paddingHorizontal: theme.space.xs,
  },
  pressed: { opacity: 0.7 },
});
