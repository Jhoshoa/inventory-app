import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { theme } from "./theme";

/** Nada que mostrar (o error): siempre dice por qué y qué hacer, nunca una pantalla en blanco. */
export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  actionLoading,
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionLoading?: boolean;
}) {
  return (
    <View style={styles.box} accessibilityRole="summary">
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <AppText variant="heading" style={styles.center}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="body" tone="muted" style={styles.center}>
          {body}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <Button title={actionLabel} onPress={onAction} loading={actionLoading} variant="secondary" style={styles.action} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", paddingHorizontal: theme.space.xl, paddingVertical: theme.space.xxl, gap: theme.space.sm },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
    marginBottom: theme.space.sm,
  },
  center: { textAlign: "center" },
  action: { marginTop: theme.space.md, alignSelf: "stretch" },
});
