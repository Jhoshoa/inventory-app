import Constants from "expo-constants";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { api, ApiError } from "@/data/api";
import { saveSession } from "./secureStorage";
import { useSession } from "./sessionStore";
import type { AuthResponse } from "./types";

/** Ruta a la que vuelve Supabase después de Google (`+native-intent.tsx` la manda a Entrar). */
export const GOOGLE_RETURN_PATH = "auth/callback";

/**
 * A dónde vuelve el navegador: `tutiendamiga://auth/callback` en la app instalada y
 * `exp://<host>/--/auth/callback` en Expo Go. El backend acepta solo esas.
 *
 * En Expo Go `Linking.createURL` devuelve igual `tutiendamiga://…` (por el `scheme` de
 * app.config.ts), y Expo Go no abre ese esquema: la vuelta nunca llegaría. Se arma a mano.
 */
export function googleReturnUrl(): string {
  const hostUri = Constants.expoConfig?.hostUri;
  // `expoGoConfig` existe solo en Expo Go (executionEnvironment ahí dice "bare").
  if (Constants.expoGoConfig && hostUri) {
    return `exp://${hostUri.replace(/\/+$/, "")}/--/${GOOGLE_RETURN_PATH}`;
  }
  return Linking.createURL(GOOGLE_RETURN_PATH);
}

/** Lee `code`, `state` y un posible error de la vuelta (Supabase usa la query y a veces el `#`). */
export function parseAuthReturn(url: string): Record<string, string> {
  const params: Record<string, string> = {};
  const parts = [url.split("#")[0]?.split("?")[1], url.split("#")[1]];
  for (const part of parts) {
    if (!part) continue;
    for (const pair of part.split("&")) {
      const [rawKey, ...rest] = pair.split("=");
      if (!rawKey) continue;
      try {
        params[decodeURIComponent(rawKey)] = decodeURIComponent(rest.join("=").replace(/\+/g, " "));
      } catch {
        // Un parámetro mal escrito no rompe el resto.
      }
    }
  }
  return params;
}

export type GoogleLoginResult = "ok" | "cancelled";

/** Cuánto se espera el enlace de vuelta si el navegador "se cerró" primero (ver abajo). */
export const LATE_RETURN_MS = 2000;

/**
 * En Android, expo-web-browser da por cerrada la sesión cuando la app vuelve al frente, y a
 * veces eso pasa antes de que llegue el enlace con el código (se vio en Expo Go). Se escucha
 * el enlace aparte para no perderlo: si llega hasta un momento después, se usa.
 */
function listenForReturn(returnUrl: string) {
  let found: string | null = null;
  let notify: ((url: string) => void) | null = null;
  const subscription = Linking.addEventListener("url", ({ url }) => {
    if (!url.startsWith(returnUrl)) return;
    found = url;
    notify?.(url);
  });
  return {
    wait(ms: number): Promise<string | null> {
      if (found) return Promise.resolve(found);
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(found), ms);
        notify = (url) => {
          clearTimeout(timer);
          resolve(url);
        };
      });
    },
    stop() {
      subscription.remove();
    },
  };
}

/** La cuenta de Google no tiene tienda: en v1 se crea en la web (403 no_store). */
export function isNoStore(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 403 &&
    typeof error.detail === "object" &&
    error.detail !== null &&
    (error.detail as { error?: unknown }).error === "no_store"
  );
}

/**
 * Entrar con Google: el backend arma la dirección de Google, se abre en el navegador del
 * teléfono y, al volver, el backend cambia el código por la sesión (como en la web).
 */
export async function loginWithGoogle(): Promise<GoogleLoginResult> {
  const returnUrl = googleReturnUrl();
  const start = await api.request<{ url: string }>("/auth/oauth/google", {
    method: "POST",
    body: { app_redirect: returnUrl },
    auth: false,
  });
  const late = listenForReturn(returnUrl);
  let returned: string | null = null;
  try {
    const result = await WebBrowser.openAuthSessionAsync(start.url, returnUrl);
    returned = result.type === "success" ? result.url : await late.wait(LATE_RETURN_MS);
  } finally {
    late.stop();
  }
  if (!returned) return "cancelled";

  const params = parseAuthReturn(returned);
  if (params.error) {
    if (params.error === "access_denied") return "cancelled";
    throw new Error(params.error_description || "Google no dejó entrar. Intenta de nuevo.");
  }
  if (!params.code) throw new Error("Google no devolvió el acceso. Intenta de nuevo.");

  const data = await api.request<AuthResponse>("/auth/oauth/callback", {
    method: "POST",
    body: { code: params.code, state: params.state ?? null, client: "app" },
    auth: false,
  });
  await saveSession(data.refresh_token, data.user);
  useSession.getState().signIn({ accessToken: data.access_token, refreshToken: data.refresh_token }, data.user);
  return "ok";
}
