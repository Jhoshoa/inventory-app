import { AlertTriangle, CheckCircle2, Info, WifiOff, XCircle } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

type Variant = "info" | "success" | "warning" | "danger" | "offline";

const look = {
  info: { bg: theme.colors.status.infoBg, border: theme.colors.status.infoBorder, fg: theme.colors.status.info, Icon: Info },
  success: { bg: theme.colors.status.successBg, border: theme.colors.status.successBorder, fg: theme.colors.status.success, Icon: CheckCircle2 },
  warning: { bg: theme.colors.status.warningBg, border: theme.colors.status.warningBorder, fg: theme.colors.status.warning, Icon: AlertTriangle },
  danger: { bg: theme.colors.status.dangerBg, border: theme.colors.status.dangerBorder, fg: theme.colors.status.danger, Icon: XCircle },
  offline: { bg: theme.colors.app.surfaceMuted, border: theme.colors.app.borderStrong, fg: theme.colors.text.body, Icon: WifiOff },
} as const;

/** Aviso fijo (sin conexión, solo lectura, errores). Se anuncia a lectores de pantalla. */
export function Banner({
  variant = "info",
  title,
  children,
  actionLabel,
  onAction,
}: {
  variant?: Variant;
  title?: string;
  children?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { bg, border, fg, Icon } = look[variant];
  return (
    <View
      accessibilityRole={variant === "danger" ? "alert" : "summary"}
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: bg, borderColor: border }]}
    >
      <Icon size={18} color={fg} style={styles.icon} />
      <View style={styles.text}>
        {title ? (
          <AppText variant="label" style={{ color: fg }}>
            {title}
          </AppText>
        ) : null}
        {typeof children === "string" ? (
          <AppText variant="caption" style={{ color: fg }}>
            {children}
          </AppText>
        ) : (
          children
        )}
      </View>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={10}>
          <AppText variant="label" style={[styles.action, { color: fg }]}>
            {actionLabel}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.space.sm + 2,
    borderWidth: 1,
    borderRadius: theme.radius.control,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.md - 2,
  },
  icon: { marginTop: 1 },
  text: { flex: 1, gap: 2 },
  action: { textDecorationLine: "underline" },
});
