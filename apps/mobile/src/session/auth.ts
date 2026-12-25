import { api, ApiError, onSessionExpired } from "@/data/api";
import { deleteCatalog } from "@/data/db/database";
import { clearSession, loadSession, saveSession } from "./secureStorage";
import { sessionScope, useSession } from "./sessionStore";
import type { AuthResponse, SessionUser } from "./types";

/** Entrar con correo y contraseña. */
export async function login(email: string, password: string): Promise<void> {
  const data = await api.request<AuthResponse>("/auth/login", {
    method: "POST",
    body: { email: email.trim().toLowerCase(), password },
    auth: false,
  });
  await saveSession(data.refresh_token, data.user);
  useSession.getState().signIn({ accessToken: data.access_token, refreshToken: data.refresh_token }, data.user);
}

/**
 * Al abrir la app: renueva la sesión guardada. Sin red se entra igual con la última sesión
 * (el catálogo local funciona); si el servidor la rechaza, se vuelve a "Entrar".
 */
export async function restoreSession(): Promise<void> {
  const saved = await loadSession();
  if (!saved) {
    useSession.getState().signOut();
    return;
  }
  // La tienda y sucursal guardadas van en las cabeceras del refresh: renovar no cambia de tienda.
  useSession.getState().signIn({ accessToken: null, refreshToken: saved.refreshToken }, saved.user, true);
  try {
    const data = await api.request<AuthResponse>("/auth/refresh", {
      method: "POST",
      body: { refresh_token: saved.refreshToken },
      auth: false,
      timeoutMs: 8000,
    });
    await saveSession(data.refresh_token, data.user);
    useSession.getState().signIn({ accessToken: data.access_token, refreshToken: data.refresh_token }, data.user);
  } catch (error) {
    if (error instanceof ApiError && (error.isOffline || error.status >= 500)) return; // sigue sin conexión
    await clearSession();
    useSession.getState().signOut();
  }
}

/** Cerrar sesión: avisa al servidor (si hay red) y borra del teléfono la sesión y el catálogo. */
export async function logout(): Promise<void> {
  const { user } = useSession.getState();
  await api.request("/auth/logout", { method: "POST", timeoutMs: 5000 }).catch(() => undefined);
  await forgetDevice(user);
}

async function forgetDevice(user: SessionUser | null) {
  await clearSession();
  const scope = sessionScope(user);
  if (scope) await deleteCatalog(scope);
  useSession.getState().signOut();
}

/** Cambiar de negocio o sucursal: la API devuelve el `user` de la sesión en esa tienda. */
export async function switchContext(storeId: string, branchId: string | null): Promise<void> {
  const data = await api.request<{ user: SessionUser }>("/session/context", {
    method: "POST",
    body: { store_id: storeId, branch_id: branchId },
  });
  const { refreshToken } = useSession.getState();
  if (refreshToken) await saveSession(refreshToken, data.user);
  useSession.getState().setUser(data.user);
}

// La API rechazó la renovación (sesión vencida o cerrada en otro lado): se vuelve a entrar.
// No se borra el catálogo: es del negocio, y al entrar de nuevo se reusa.
onSessionExpired(() => {
  void clearSession().then(() => useSession.getState().signOut());
});
