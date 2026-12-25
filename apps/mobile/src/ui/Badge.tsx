import { StyleSheet, View } from "react-native";
import { AppText } from "./AppText";
import { theme } from "./theme";

type Tone = "neutral" | "success" | "warning" | "danger" | "brand";

const look: Record<Tone, { bg: string; fg: string; border: string }> = {
  neutral: { bg: theme.colors.app.surfaceMuted, fg: theme.colors.text.body, border: theme.colors.app.border },
  success: { bg: theme.colors.status.successBg, fg: theme.colors.status.success, border: theme.colors.status.successBorder },
  warning: { bg: theme.colors.status.warningBg, fg: theme.colors.status.warning, border: theme.colors.status.warningBorder },
  danger: { bg: theme.colors.status.dangerBg, fg: theme.colors.status.danger, border: theme.colors.status.dangerBorder },
  brand: { bg: theme.colors.brand[50], fg: theme.colors.brand[700], border: theme.colors.brand[100] },
};

export function Badge({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  const colors = look[tone];
  return (
    <View style={[styles.badge, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <AppText variant="label" style={{ color: colors.fg, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderWidth: 1, borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 2, alignSelf: "flex-start" },
});
