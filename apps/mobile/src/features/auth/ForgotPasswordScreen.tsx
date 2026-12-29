import { useLocalSearchParams, useRouter } from "expo-router";
import { MailCheck } from "lucide-react-native";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "@/data/api";
import { useIsOnline } from "@/features/sync/useConnection";
import { AppText, Banner, Button, TextField, theme } from "@/ui";
import { validateLogin } from "./LoginScreen";

/**
 * Recuperar la contraseña: se pide el enlace desde la app; el correo abre la web en el
 * teléfono, ahí se elige la contraseña nueva y se vuelve a entrar aquí. El servidor responde
 * igual exista o no la cuenta (no se puede averiguar quién tiene cuenta).
 */
export function ForgotPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(typeof params.email === "string" ? params.email : "");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const online = useIsOnline();

  async function submit() {
    if (pending) return;
    const found = validateLogin(email, "x".repeat(6)).email;
    setError(found);
    setFormError(null);
    if (found) return;
    const clean = email.trim().toLowerCase();
    setPending(true);
    try {
      await api.request("/auth/forgot-password", { method: "POST", body: { email: clean }, auth: false });
      setSentTo(clean);
    } catch (failure) {
      setFormError(failure instanceof Error ? failure.message : "No se pudo enviar. Intenta de nuevo.");
    } finally {
      setPending(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <AppText variant="title" accessibilityRole="header">
            Recuperar la contraseña
          </AppText>

          {sentTo ? (
            <View style={styles.card} testID="forgot-sent">
              <MailCheck size={32} color={theme.colors.brand[600]} />
              <AppText variant="heading">Revisa tu correo</AppText>
              <AppText variant="body" tone="muted">
                Si {sentTo} tiene una cuenta, te mandamos un enlace. Ábrelo en este teléfono, elige una contraseña nueva y
                vuelve aquí para entrar.
              </AppText>
              <AppText variant="caption" tone="muted">
                ¿No llega? Mira en spam o pide otro en unos minutos.
              </AppText>
              <Button title="Volver a Entrar" onPress={() => router.back()} testID="forgot-back" />
            </View>
          ) : (
            <>
              <AppText variant="body" tone="muted">
                Escribe el correo con el que entras. Te mandamos un enlace para elegir una contraseña nueva.
              </AppText>
              {online === false ? <Banner variant="offline">Sin conexión. Para pedir el enlace necesitas internet.</Banner> : null}
              {formError ? (
                <Banner variant="danger" title="No se pudo enviar">
                  {formError}
                </Banner>
              ) : null}
              <TextField
                label="Correo electrónico"
                value={email}
                onChangeText={setEmail}
                error={error}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                returnKeyType="send"
                onSubmitEditing={submit}
                testID="forgot-email"
              />
              <Button title="Enviar el enlace" onPress={submit} loading={pending} testID="forgot-submit" />
              <Button title="Volver" variant="ghost" onPress={() => router.back()} />
              <AppText variant="caption" tone="muted">
                Si entras con Google, no necesitas contraseña: usa “Continuar con Google”.
              </AppText>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: theme.space.xl, gap: theme.space.lg, justifyContent: "center" },
  card: {
    gap: theme.space.md,
    padding: theme.space.xl,
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.app.surface,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
  },
});
