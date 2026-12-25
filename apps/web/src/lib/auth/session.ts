import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SESSION_COOKIE,
  serializeSession,
  branchIdFromSession,
  storeIdFromSession,
} from "./cookies";
import { storeLocaleFrom, type StoreLocale } from "@/lib/format/storeLocale";
import { storeFormat, type StoreFormat } from "@/lib/format/storeFormat";
import type { AuthUser, UserRole } from "./types";

export { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, SESSION_COOKIE, serializeSession };

export interface Session {
  userId: string;
  email: string;
  storeId: string | null;
  /** Sucursal con la que entra (Fase 1d); null en sesiones de antes hasta renovarse. */
  branchId: string | null;
  storeName: string;
  /** Tiendas donde trabaja hoy (Fase 2); 1 en sesiones de antes. */
  storesCount: number;
  /** Nombre de la sucursal (Fase 3b); null en sesiones de antes. */
  branchName: string | null;
  /** Sucursales donde puede trabajar en esta tienda (Fase 3b); 1 en sesiones de antes. */
  branchesCount: number;
  /** La sucursal de la sesión es la Principal (Fase 3c); true en sesiones de antes. */
  branchIsPrimary: boolean;
  fullName: string | null;
  role: UserRole;
  trialExpiresAt: string | null;
  daysUntilTrialEnds: number | null;
  subscriptionStatus: string | null;
  accessStatus: string | null;
  /** Plan Internacional: moneda y formato del negocio (Bolivia si la sesión es de antes). */
  storeLocale?: StoreLocale;
}

export async function getAuthToken() {
  const cookieStore = await cookies();
  return cookieStore.get(ACCESS_TOKEN_COOKIE)?.value ?? null;
}

/** Tienda de la sesión para `x-store-id` (ver storeIdFromSession). */
export async function getSessionStoreId(): Promise<string | null> {
  const cookieStore = await cookies();
  return storeIdFromSession(cookieStore.get(SESSION_COOKIE)?.value);
}

/** Sucursal de la sesión para `x-branch-id` (ver branchIdFromSession). */
export async function getSessionBranchId(): Promise<string | null> {
  const cookieStore = await cookies();
  return branchIdFromSession(cookieStore.get(SESSION_COOKIE)?.value);
}

export async function getSession(): Promise<Session | null> {
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE)?.value;

  if (!rawSession) return null;

  try {
    return sessionFromUser(JSON.parse(Buffer.from(rawSession, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}

export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

function sessionFromUser(user: AuthUser): Session {
  return {
    userId: user.id,
    email: user.email,
    storeId: user.store_id ?? null,
    branchId: user.branch_id ?? null,
    storeName: user.store_name ?? "Mi tienda",
    storesCount: typeof user.stores_count === "number" && user.stores_count > 0 ? user.stores_count : 1,
    branchName: user.branch_name ?? null,
    branchesCount: typeof user.branches_count === "number" && user.branches_count > 0 ? user.branches_count : 1,
    branchIsPrimary: user.branch_is_primary !== false,
    fullName: user.full_name ?? null,
    role: user.role ?? "cashier",
    trialExpiresAt: user.trial_expires_at ?? null,
    daysUntilTrialEnds: user.days_until_trial_ends ?? null,
    subscriptionStatus: user.subscription_status ?? null,
    accessStatus: user.access_status ?? null,
    storeLocale: storeLocaleFrom(user as unknown as Record<string, unknown>),
  };
}

/** Moneda, números y horas del negocio de la sesión, para server actions y páginas
 * (plan Internacional I2). Sin sesión, Bolivia. */
export async function getSessionStoreFormat(): Promise<StoreFormat> {
  return storeFormat((await getSession())?.storeLocale);
}
