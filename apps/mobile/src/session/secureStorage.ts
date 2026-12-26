import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import type { SessionUser } from "./types";

/**
 * Lo que la sesión guarda en el teléfono, cifrado por el sistema (Keychain / Keystore).
 * El access token NO se guarda: vive en memoria y se renueva al abrir la app.
 */
const KEYS = {
  refreshToken: "inv.refresh_token",
  user: "inv.session_user",
  deviceId: "inv.device_id",
} as const;

const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

export async function saveSession(refreshToken: string, user: SessionUser): Promise<void> {
  await SecureStore.setItemAsync(KEYS.refreshToken, refreshToken, OPTIONS);
  await SecureStore.setItemAsync(KEYS.user, JSON.stringify(user), OPTIONS);
}

export async function loadSession(): Promise<{ refreshToken: string; user: SessionUser } | null> {
  const [refreshToken, rawUser] = await Promise.all([
    SecureStore.getItemAsync(KEYS.refreshToken, OPTIONS),
    SecureStore.getItemAsync(KEYS.user, OPTIONS),
  ]);
  if (!refreshToken || !rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as SessionUser;
    return user && typeof user.id === "string" ? { refreshToken, user } : null;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  await Promise.all([SecureStore.deleteItemAsync(KEYS.refreshToken, OPTIONS), SecureStore.deleteItemAsync(KEYS.user, OPTIONS)]);
}

let deviceIdCache: string | null = null;

/** El id ya cargado (o null si todavía no se leyó del secure-store). */
export function peekDeviceId(): string | null {
  return deviceIdCache;
}

/** Id de este equipo para el sync (igual que la web): se crea una vez y no cambia. */
export async function getDeviceId(): Promise<string> {
  if (deviceIdCache) return deviceIdCache;
  const saved = await SecureStore.getItemAsync(KEYS.deviceId, OPTIONS);
  if (saved) return (deviceIdCache = saved);
  const created = `mobile-${Crypto.randomUUID()}`;
  await SecureStore.setItemAsync(KEYS.deviceId, created, OPTIONS);
  return (deviceIdCache = created);
}
