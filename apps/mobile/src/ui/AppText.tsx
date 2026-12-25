import { StyleSheet, Text, type TextProps } from "react-native";
import { theme } from "./theme";

export type TextVariant = "display" | "title" | "heading" | "body" | "bodyStrong" | "label" | "caption" | "money";
export type TextTone = "strong" | "body" | "muted" | "inverse" | "danger" | "success" | "warning" | "brand";

const tones: Record<TextTone, string> = {
  strong: theme.colors.text.strong,
  body: theme.colors.text.body,
  muted: theme.colors.text.muted,
  inverse: theme.colors.text.inverse,
  danger: theme.colors.status.danger,
  success: theme.colors.status.success,
  warning: theme.colors.status.warning,
  brand: theme.colors.brand[700],
};

/** Texto con la tipografía del panel. Respeta el tamaño de letra del sistema (accesibilidad). */
export function AppText({
  variant = "body",
  tone,
  style,
  maxFontSizeMultiplier = 1.6,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone }) {
  const defaultTone: TextTone = variant === "caption" || variant === "label" ? "muted" : variant === "body" ? "body" : "strong";
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[styles[variant], { color: tones[tone ?? defaultTone] }, style]}
      {...props}
    />
  );
}

const styles = StyleSheet.create({
  display: { fontFamily: theme.fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
  title: { fontFamily: theme.fonts.extrabold, fontSize: 24, lineHeight: 30, letterSpacing: -0.3 },
  heading: { fontFamily: theme.fonts.bold, fontSize: 17, lineHeight: 23 },
  body: { fontFamily: theme.fonts.regular, fontSize: 15, lineHeight: 21 },
  bodyStrong: { fontFamily: theme.fonts.semibold, fontSize: 15, lineHeight: 21 },
  label: { fontFamily: theme.fonts.semibold, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: theme.fonts.regular, fontSize: 13, lineHeight: 18 },
  // Montos: números de ancho fijo para que las columnas no "bailen".
  money: { fontFamily: theme.fonts.bold, fontSize: 17, lineHeight: 23, fontVariant: ["tabular-nums"] },
});
