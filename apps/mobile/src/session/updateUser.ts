import { saveSession } from "./secureStorage";
import { useSession } from "./sessionStore";
import type { SessionUser } from "./types";

/**
 * Después de cambiar el nombre, el país o la moneda en Ajustes: lo nuevo entra en la sesión
 * guardada (formatos de plata, nombre arriba) sin volver a entrar.
 */
export async function updateSessionUser(patch: Partial<SessionUser>): Promise<void> {
  const { user, refreshToken } = useSession.getState();
  if (!user) return;
  const next = { ...user, ...patch };
  if (refreshToken) await saveSession(refreshToken, next);
  useSession.getState().setUser(next);
}
