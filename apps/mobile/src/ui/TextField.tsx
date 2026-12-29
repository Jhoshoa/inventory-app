import { Eye, EyeOff } from "lucide-react-native";
import { forwardRef, useId, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

type Props = TextInputProps & {
  label: string;
  error?: string | null;
  hint?: string;
  /** Campo de contraseña con botón para mostrarla. */
  secret?: boolean;
  /** Estilo del bloque entero (etiqueta + campo + ayuda), p. ej. `flex: 1` en una fila. */
  containerStyle?: StyleProp<ViewStyle>;
};

/** Campo con etiqueta visible, error debajo y foco marcado (no solo por color: borde más grueso). */
export const TextField = forwardRef<ComponentRef<typeof TextInput>, Props>(function TextField(
  { label, error, hint, secret = false, style, containerStyle, onFocus, onBlur, ...props },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const id = useId();
  const borderColor = error ? theme.colors.status.danger : focused ? theme.colors.focus.ring : theme.colors.app.borderStrong;
  // Apagado (editable={false}): fondo gris y texto tenue, como un campo deshabilitado de la web.
  const disabled = props.editable === false;
  return (
    <View style={[styles.wrapper, containerStyle]}>
      <AppText variant="label" tone={disabled ? "muted" : "strong"} nativeID={`${id}-label`}>
        {label}
      </AppText>
      <View style={[styles.box, disabled && styles.boxDisabled, { borderColor, borderWidth: focused || error ? 2 : 1 }]}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-label`}
          accessibilityHint={error ?? hint}
          placeholderTextColor={theme.colors.text.disabled}
          secureTextEntry={secret && !revealed}
          accessibilityState={disabled ? { disabled: true } : undefined}
          style={[styles.input, disabled && styles.inputDisabled, style]}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...props}
        />
        {secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? "Ocultar contraseña" : "Mostrar contraseña"}
            onPress={() => setRevealed((value) => !value)}
            hitSlop={12}
            style={styles.reveal}
          >
            {revealed ? <EyeOff size={20} color={theme.colors.text.muted} /> : <Eye size={20} color={theme.colors.text.muted} />}
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption">{hint}</AppText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: { gap: theme.space.xs + 2 },
  box: {
    minHeight: theme.controlHeight,
    borderRadius: theme.radius.control,
    backgroundColor: theme.colors.app.surface,
    flexDirection: "row",
    alignItems: "center",
  },
  input: {
    flex: 1,
    paddingHorizontal: theme.space.md + 2,
    paddingVertical: theme.space.md,
    fontFamily: theme.fonts.regular,
    fontSize: 16, // 16 o más: iOS no hace zoom y se lee bien
    color: theme.colors.text.strong,
  },
  reveal: { paddingHorizontal: theme.space.md },
  boxDisabled: { backgroundColor: theme.colors.app.surfaceMuted },
  inputDisabled: { color: theme.colors.text.muted },
});
