import { APP_VERSION, API_URL, CLIENT_PLATFORM } from "@/config/env";
import { saveSession } from "@/session/secureStorage";
import { useSession } from "@/session/sessionStore";
import type { AuthResponse } from "@/session/types";
import { createApiClient } from "./client";
import { ApiError } from "./errors";

/** Renueva la sesión con el refresh token (Supabase lo rota: se guarda el nuevo enseguida). */
async function refreshSession(): Promise<boolean> {
  const { refreshToken } = useSession.getState();
  if (!refreshToken) return false;
  try {
    const data = await api.request<AuthResponse>("/auth/refresh", {
      method: "POST",
      body: { refresh_token: refreshToken },
      auth: false,
    });
    await saveSession(data.refresh_token, data.user);
    useSession.getState().signIn({ accessToken: data.access_token, refreshToken: data.refresh_token }, data.user);
    return true;
  } catch (error) {
    // Sin red no se cierra la sesión: se sigue trabajando con lo guardado.
    if (error instanceof ApiError && error.isOffline) throw error;
    return false;
  }
}

export const api = createApiClient({
  baseUrl: API_URL,
  clientPlatform: CLIENT_PLATFORM,
  clientVersion: APP_VERSION,
  getSession: () => {
    const { accessToken, user } = useSession.getState();
    return { accessToken, storeId: user?.store_id ?? null, branchId: user?.branch_id ?? null };
  },
  refreshSession,
  onSessionExpired: () => {
    // Lo maneja auth.expireSession (borra lo guardado); acá solo se marca.
    sessionExpiredListeners.forEach((listener) => listener());
  },
  onUpdateRequired: () => useSession.getState().setUpdateRequired(),
});

const sessionExpiredListeners = new Set<() => void>();
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

export { ApiError } from "./errors";
