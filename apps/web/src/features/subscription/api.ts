import { apiRequest } from "@/lib/api/client";
import { getAuthToken } from "@/lib/auth/session";
import {
  accessFromMe,
  FULL_ACCESS,
  subscriptionFromMe,
  type AccessState,
  type MeAccessPayload,
  type SubscriptionNotice,
} from "./access";

/**
 * Nivel de acceso actual. Nunca falla: si la API no responde se asume acceso
 * completo (la API sigue bloqueando lo que corresponda con 402).
 */
export async function getAccess(): Promise<AccessState> {
  return (await getMe()).access;
}

export interface MeStatus {
  access: AccessState;
  platformRole: string | null;
  /** null si la API no respondió: el marco usa lo de la sesión. */
  subscription: SubscriptionNotice | null;
}

/** Acceso, cobro y rol de plataforma (admin | billing | support) en una sola llamada a /auth/me. */
export async function getMe(): Promise<MeStatus> {
  const token = await getAuthToken();
  if (!token) return { access: FULL_ACCESS, platformRole: null, subscription: null };
  const result = await apiRequest<MeAccessPayload>("/auth/me", { token }).catch(() => null);
  if (!result?.ok) return { access: FULL_ACCESS, platformRole: null, subscription: null };
  return {
    access: accessFromMe(result.data),
    platformRole: result.data.platform_role ?? null,
    subscription: subscriptionFromMe(result.data),
  };
}
