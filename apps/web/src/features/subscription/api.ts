import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import { accessFromMe, FULL_ACCESS, type AccessState, type MeAccessPayload } from "./access";

/**
 * Nivel de acceso actual. Nunca falla: si la API no responde se asume acceso
 * completo (la API sigue bloqueando lo que corresponda con 402).
 */
export async function getAccess(): Promise<AccessState> {
  const token = await getAuthToken();
  if (!token) return FULL_ACCESS;
  const result = await apiRequest<MeAccessPayload>("/auth/me", { token }).catch(() => null);
  return result?.ok ? accessFromMe(result.data) : FULL_ACCESS;
}
