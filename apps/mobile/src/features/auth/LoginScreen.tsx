import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useRef, useState, type ComponentRef } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, type TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WEB_URL } from "@/config/env";
import { ApiError } from "@/data/api";
import { useIsOnline } from "@/features/sync/useConnection";
import { login } from "@/session/auth";
import { isNoStore, loginWithGoogle } from "@/session/googleLogin";
import { GoogleMark } from "./GoogleMark";
import { AppText, Banner, BrandMark, Button, TextField, theme } from "@/ui";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateLogin(email: string, password: string): { email?: string; password?: string } {
  const errors: { email?: string; password?: string } = {};
  if (!email.trim()) errors.email = "Escribe tu correo.";
  else if (!EMAIL_RE.test(email.trim())) errors.email = "Ese correo no parece válido.";
  if (!password) errors.password = "Escribe tu contraseña.";
  else if (password.length < 6) errors.password = "La contraseña tiene al menos 6 caracteres.";
  return errors;
}

/** Entrar (M1): con correo o con Google. Crear la tienda se hace en la web (v1). */
export function LoginScreen() {
  const router = useRouter();
  const [googlePending, setGooglePending] = useState(false);
  const [noStore, setNoStore] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const online = useIsOnline();

  async function google() {
    if (googlePending || pending) return;
    setFormError(null);
    setNoStore(false);
    setGooglePending(true);
    try {
      await loginWithGoogle();
    } catch (error) {
      if (isNoStore(error)) setNoStore(true);
      else setFormError(error instanceof Error ? error.message : "No se pudo entrar con Google. Intenta de nuevo.");
    } finally {
      setGooglePending(false);
    }
  }

  async function submit() {
    if (pending || googlePending) return;
    const found = validateLogin(email, password);
    setErrors(found);
    setFormError(null);
    if (found.email || found.password) return;
    setPending(true);
    try {
      await login(email, password);
    } catch (error) {
      setFormError(
        error instanceof ApiError && error.status === 401
          ? "Correo o contraseña incorrectos."
          : error instanceof Error
            ? error.message
            : "No se pudo entrar. Intenta de nuevo.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <BrandMark size={64} />
            <AppText variant="display">Tu Tiendamiga</AppText>
            <AppText variant="body" tone="muted">
              Entra para vender y ver tu tienda.
            </AppText>
          </View>

          {online === false ? <Banner variant="offline">Sin conexión. Para entrar la primera vez necesitas internet.</Banner> : null}
          {noStore ? (
            <Banner variant="warning" title="Esa cuenta todavía no tiene tienda">
              Crea tu tienda en la web con la misma cuenta de Google y vuelve a entrar aquí.
            </Banner>
          ) : null}
          {formError ? (
            <Banner variant="danger" title="No pudimos entrar">
              {formError}
            </Banner>
          ) : null}

          <View style={styles.form}>
            <TextField
              label="Correo electrónico"
              value={email}
              onChangeText={setEmail}
              error={errors.email}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              keyboardType="email-address"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              testID="login-email"
            />
            <TextField
              ref={passwordRef}
              label="Contraseña"
              value={password}
              onChangeText={setPassword}
              error={errors.password}
              secret
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
              testID="login-password"
            />
            <Button title="Entrar" onPress={submit} loading={pending} testID="login-submit" />
            <Button
              title="¿Olvidaste tu contraseña?"
              variant="ghost"
              onPress={() => router.push({ pathname: "/recuperar", params: email.trim() ? { email: email.trim() } : {} })}
              testID="login-forgot"
            />
            <View style={styles.divider}>
              <View style={styles.line} />
              <AppText variant="caption" tone="muted">
                o
              </AppText>
              <View style={styles.line} />
            </View>
            <Button
              title="Continuar con Google"
              variant="secondary"
              icon={<GoogleMark />}
              onPress={google}
              loading={googlePending}
              testID="login-google"
            />
          </View>

          {/* Como la web: una línea. Crear la tienda se hace en la web (se abre el navegador). */}
          <View style={styles.footer}>
            <AppText variant="body" tone="muted">
              ¿No tienes cuenta?
            </AppText>
            <Pressable
              accessibilityRole="link"
              accessibilityHint="Abre la web para crear tu tienda"
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/register`)}
              hitSlop={10}
              style={styles.footerLink}
              testID="login-register"
            >
              <AppText variant="bodyStrong" tone="brand">
                Crea tu tienda gratis
              </AppText>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: theme.space.xl, gap: theme.space.lg, justifyContent: "center" },
  brand: { alignItems: "center", gap: theme.space.sm, marginBottom: theme.space.md },
  form: { gap: theme.space.lg },
  divider: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  line: { flex: 1, height: 1, backgroundColor: theme.colors.app.border },
  footer: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 4, marginTop: theme.space.lg },
  footerLink: { minHeight: 44, justifyContent: "center" },
});
