import { canManageSettings } from "@inventory/core/auth";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useIsOnline } from "@/features/sync/useConnection";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Banner, EmptyState, Skeleton, theme } from "@/ui";

/** Lo que comparten las pantallas de Ajustes: solo el dueño, con internet, y el plan al día para cambiar. */
export function SettingsGate({ children }: { children: ReactNode }) {
  const role = useSession((state) => state.user?.role);
  const online = useIsOnline();
  if (!canManageSettings(role)) return <EmptyState title="Solo el dueño" body="Los ajustes de la tienda los cambia el dueño." />;
  if (online === false) return <EmptyState title="Sin conexión" body="Para ver y cambiar los ajustes necesitas internet." />;
  return <>{children}</>;
}

/** Con el plan vencido se ve todo, pero no se guarda (lo mismo revisa la API). */
export function useCanSave() {
  const user = useSession((state) => state.user);
  return accessLevel(user) === "full";
}

export function ReadOnlyNotice() {
  return useCanSave() ? null : <Banner variant="warning" title="Solo lectura">Con el plan vencido puedes ver los ajustes, pero no cambiarlos.</Banner>;
}

/** La frase de arriba de cada sección (la descripción de SettingsHeader en la web). */
export function SettingsIntro({ children }: { children: ReactNode }) {
  return <AppText variant="body" tone="muted">{children}</AppText>;
}

export function SettingsScroll({ children }: { children: ReactNode }) {
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function SettingsLoading() {
  return (
    <View style={styles.content}>
      <Skeleton height={56} />
      <Skeleton height={56} />
      <Skeleton height={56} />
    </View>
  );
}

export const settingsStyles = StyleSheet.create({
  gap: { gap: theme.space.md },
});

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
});
