import type { AuthResponse, AuthUser } from "./types";

// Este modulo no importa `next/headers` a proposito: lo usan tanto el middleware
// como los route handlers y las server actions.

export const ACCESS_TOKEN_COOKIE = "inventory_access_token";
export const REFRESH_TOKEN_COOKIE = "inventory_refresh_token";
export const SESSION_COOKIE = "inventory_session";

export const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 8;
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export interface AuthCookie {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    sameSite: "lax";
    secure: boolean;
    path: "/";
    maxAge: number;
  };
}

export function serializeSession(user: AuthUser) {
  return Buffer.from(JSON.stringify(user), "utf8").toString("base64url");
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tienda de la sesión de este equipo (Fase 2). Va como `x-store-id` en cada petición y al
 * renovar: la API usa esa tienda (si la persona todavía trabaja ahí), aunque en otro
 * equipo se haya elegido otra. Sin cookie o con algo raro: null (la API elige).
 */
export function storeIdFromSession(raw: string | null | undefined): string | null {
  return sessionUuid(raw, "store_id");
}

/** Sucursal de la sesión para `x-branch-id` (Fase 3b): la API usa la de este equipo. */
export function branchIdFromSession(raw: string | null | undefined): string | null {
  return sessionUuid(raw, "branch_id");
}

function sessionUuid(raw: string | null | undefined, key: "store_id" | "branch_id"): string | null {
  if (!raw) return null;
  try {
    const user = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<AuthUser>;
    const value = user[key];
    return typeof value === "string" && UUID_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function authCookieOptions(maxAge: number): AuthCookie["options"] {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export function authCookies(auth: AuthResponse): AuthCookie[] {
  return [
    {
      name: ACCESS_TOKEN_COOKIE,
      value: auth.access_token,
      options: authCookieOptions(AUTH_COOKIE_MAX_AGE_SECONDS),
    },
    {
      name: REFRESH_TOKEN_COOKIE,
      value: auth.refresh_token,
      options: authCookieOptions(REFRESH_COOKIE_MAX_AGE_SECONDS),
    },
    {
      name: SESSION_COOKIE,
      value: serializeSession(auth.user),
      options: authCookieOptions(AUTH_COOKIE_MAX_AGE_SECONDS),
    },
  ];
}
