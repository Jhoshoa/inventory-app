import { roleText } from "@inventory/core/auth";
import { initials } from "@inventory/core/team/users";
import { useRouter } from "expo-router";
import { LogOut, UserX } from "lucide-react-native";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { api, ApiError } from "@/data/api";
import { useIsOnline } from "@/features/sync/useConnection";
import { useSession } from "@/session/sessionStore";
import { deletionRequested } from "@/session/types";
import { AppText, Banner, Button, Card, ListRow, Separator, theme } from "@/ui";
import { useLogout } from "./useLogout";

/**
 * Mi perfil (tablero P12, como la web): nombre y rol, el correo, cambiar la contraseña con el
 * enlace de recuperación, borrar la cuenta y cerrar sesión. El dueño llega desde
 * Configuración; todos, desde Más.
 */
export function ProfileScreen() {
  const router = useRouter();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const { leaving, confirmLogout } = useLogout();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;
  const name = user.full_name?.trim() || user.email.split("@")[0];

  async function sendPasswordLink() {
    if (sending || !user) return;
    setError(null);
    setSending(true);
    try {
      await api.request("/auth/forgot-password", { method: "POST", body: { email: user.email }, auth: false });
      setSent(true);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "No se pudo enviar el correo. Revisa tu conexión.");
    } finally {
      setSending(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Card style={styles.who}>
        <View style={styles.avatar} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <AppText variant="heading" style={styles.avatarText}>
            {initials({ full_name: user.full_name ?? null, email: user.email })}
          </AppText>
        </View>
        <View style={styles.flex}>
          <AppText variant="heading" numberOfLines={1}>
            {name}
          </AppText>
          <AppText variant="caption" numberOfLines={1}>
            {roleText(user.role)} · {user.store_name ?? "Tu tienda"}
          </AppText>
        </View>
      </Card>

      <Card style={styles.gap}>
        <View>
          <AppText variant="label" tone="body">
            Correo
          </AppText>
          <AppText variant="bodyStrong" selectable testID="profile-email">
            {user.email}
          </AppText>
          <AppText variant="caption">Es tu usuario para entrar.</AppText>
        </View>
        <Separator />
        <View style={styles.password}>
          <View style={styles.flex}>
            <AppText variant="label" tone="body">
              Contraseña
            </AppText>
            <AppText variant="caption" accessibilityLiveRegion="polite">
              {sent
                ? "Revisa tu correo y sigue el enlace para elegir una nueva."
                : online === false
                  ? "Necesita internet para enviarte el enlace."
                  : "Te enviamos un enlace para cambiarla."}
            </AppText>
          </View>
          <Button
            title={sending ? "Enviando…" : sent ? "Enviado" : "Cambiar"}
            variant="secondary"
            loading={sending}
            disabled={sent || online === false}
            onPress={() => void sendPasswordLink()}
            testID="profile-password"
          />
        </View>
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <AppText variant="caption">Si entras con Google, la contraseña se maneja en tu cuenta de Google.</AppText>
      </Card>

      <Card padded={false}>
        <ListRow
          left={<UserX size={20} color={theme.colors.status.danger} />}
          title="Borrar mi cuenta"
          subtitle={deletionRequested(user) && user.role === "owner" ? "Pedido en curso: ver o cancelar" : "Pedirlo, con 30 días para cancelar"}
          onPress={() => router.push("/borrar-cuenta")}
          testID="profile-delete-account"
        />
      </Card>

      <Button
        title="Cerrar sesión"
        variant="secondary"
        icon={<LogOut size={18} color={theme.colors.text.strong} />}
        loading={leaving}
        onPress={() => void confirmLogout()}
        testID="profile-logout"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  who: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: theme.colors.brand[50] },
  avatarText: { color: theme.colors.brand[700] },
  flex: { flex: 1, gap: 2 },
  gap: { gap: theme.space.md },
  password: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
});
