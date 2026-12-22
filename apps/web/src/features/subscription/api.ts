import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import { accessFromMe, FULL_ACCESS, type AccessState, type MeAccessPayload } from "./access";

/**
 * Nivel de acceso actual. Nunca falla: si la API no responde se asume acceso
 * completo (la API sigue bloqueando lo que corresponda con 402).
 */
export async function getAccess(): Promise<AccessState> {
  return (await getMe()).access;
}

/** Acceso de la tienda y rol de plataforma (admin | billing | support) en una sola llamada a /auth/me. */
export async function getMe(): Promise<{ access: AccessState; platformRole: string | null }> {
  const token = await getAuthToken();
  if (!token) return { access: FULL_ACCESS, platformRole: null };
  const result = await apiRequest<MeAccessPayload>("/auth/me", { token }).catch(() => null);
  if (!result?.ok) return { access: FULL_ACCESS, platformRole: null };
  return { access: accessFromMe(result.data), platformRole: result.data.platform_role ?? null };
}
