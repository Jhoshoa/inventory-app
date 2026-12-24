"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { apiRequest } from "@/lib/api/client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  SESSION_COOKIE,
  getAuthToken,
  serializeSession,
} from "@/lib/auth/session";
import { authCookieOptions, authCookies } from "@/lib/auth/cookies";
import type { AuthResponse } from "@/lib/auth/types";
import { validateAcceptInvitationForm, validateInviteCashierForm } from "./schemas";
import type {
  AcceptInvitationFormValues,
  AcceptInvitationState,
  InviteCashierFormValues,
  InviteCashierState,
  UserActionState,
  UserInvitationCreated,
  UserResponse,
  UserRoleValue,
} from "./types";

export async function inviteCashierAction(
  _previousState: InviteCashierState,
  formData: FormData,
): Promise<InviteCashierState> {
  const rawEmail = formData.get("email");
  const rawRole = formData.get("role");

  const values: InviteCashierFormValues = {
    email: (typeof rawEmail === "string" ? rawEmail : "").trim(),
    role: rawRole === "owner" ? "owner" : rawRole === "manager" ? "manager" : "cashier",
    branch_ids: formData.getAll("branch_ids").filter((value): value is string => typeof value === "string" && value !== ""),
  };

  const fieldErrors = validateInviteCashierForm(values);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, message: "Corrige los errores del formulario", fieldErrors };
  }

  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar.", fieldErrors: {} };

  const result = await apiRequest<UserInvitationCreated>("/user-invitations", {
    method: "POST",
    token,
    body: {
      email: values.email,
      role: values.role,
      ...(values.role !== "owner" && values.branch_ids?.length ? { branch_ids: values.branch_ids } : {}),
    },
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message, fieldErrors: {} };
  }

  revalidatePath("/dashboard/settings", "layout");
  return {
    ok: true,
    message: `Invitacion enviada a ${values.email}`,
    devInviteUrl: result.data.dev_invite_url ?? null,
    fieldErrors: {},
  };
}

export async function revokeInvitationAction(invitationId: string): Promise<UserActionState> {
  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };

  const result = await apiRequest(`/user-invitations/${invitationId}/revoke`, {
    method: "POST",
    token,
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message };
  }

  revalidatePath("/dashboard/settings", "layout");
  return { ok: true, message: "Invitacion revocada" };
}

export async function resendInvitationAction(invitationId: string): Promise<UserActionState> {
  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };

  const result = await apiRequest<UserInvitationCreated>(`/user-invitations/${invitationId}/resend`, {
    method: "POST",
    token,
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message };
  }

  revalidatePath("/dashboard/settings", "layout");
  return { ok: true, message: "Invitacion reenviada" };
}

export async function updateUserRoleAction(userId: string, role: UserRoleValue): Promise<UserActionState> {
  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };

  const result = await apiRequest<UserResponse>(`/users/${userId}/role`, {
    method: "PATCH",
    token,
    body: { role },
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message };
  }

  revalidatePath("/dashboard/settings", "layout");
  return { ok: true, message: "Rol actualizado" };
}

export async function updateUserStatusAction(userId: string, isActive: boolean): Promise<UserActionState> {
  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };

  const result = await apiRequest<UserResponse>(`/users/${userId}/status`, {
    method: "PATCH",
    token,
    body: { is_active: isActive },
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message };
  }

  revalidatePath("/dashboard/settings", "layout");
  return { ok: true, message: isActive ? "Usuario activado" : "Usuario desactivado" };
}

const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 8;
const REFRESH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export async function acceptInvitationAction(
  token: string,
  _previousState: AcceptInvitationState,
  formData: FormData,
): Promise<AcceptInvitationState> {
  const rawFullName = formData.get("full_name");
  const rawPassword = formData.get("password");

  const values: AcceptInvitationFormValues = {
    full_name: (typeof rawFullName === "string" ? rawFullName : "").trim(),
    password: typeof rawPassword === "string" ? rawPassword : "",
  };

  const fieldErrors = validateAcceptInvitationForm(values);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, message: "Corrige los errores del formulario", fieldErrors };
  }

  if (!token) {
    return { ok: false, message: "Esta invitación ya no es válida.", fieldErrors: {} };
  }

  const result = await apiRequest<AuthResponse>("/user-invitations/accept", {
    method: "POST",
    body: { token, full_name: values.full_name, password: values.password },
  });

  if (!result.ok) {
    return { ok: false, message: result.error.message, fieldErrors: {} };
  }

  const secure = process.env.NODE_ENV === "production";
  const cookieStore = await cookies();
  cookieStore.set(ACCESS_TOKEN_COOKIE, result.data.access_token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  });
  cookieStore.set(REFRESH_TOKEN_COOKIE, result.data.refresh_token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  });
  cookieStore.set(SESSION_COOKIE, serializeSession(result.data.user), {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  });

  return { ok: true };
}

export interface JoinStoreState {
  ok: boolean;
  message: string;
}

/**
 * Unirse con la cuenta que ya tiene (Fase 2), escribiendo su contraseña: entra directo a
 * la tienda nueva. La cuenta es siempre la del correo invitado (la API no acepta otra).
 */
export async function joinStoreWithPasswordAction(token: string, password: string): Promise<JoinStoreState> {
  if (!token) return { ok: false, message: "Esta invitación ya no es válida." };
  if (!password) return { ok: false, message: "Escribe tu contraseña." };
  const result = await apiRequest<AuthResponse>("/user-invitations/accept-with-password", {
    method: "POST",
    body: { token, password },
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  const cookieStore = await cookies();
  for (const { name, value, options } of authCookies(result.data)) cookieStore.set(name, value, options);
  return { ok: true, message: "" };
}

/** Unirse con la sesión ya iniciada con el correo invitado (p. ej. quien entra con Google). */
export async function joinStoreWithSessionAction(token: string): Promise<JoinStoreState> {
  const authToken = await getAuthToken();
  if (!authToken) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };
  const result = await apiRequest<{ user: AuthResponse["user"] }>("/user-invitations/accept-existing", {
    method: "POST",
    token: authToken,
    body: { token },
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, serializeSession(result.data.user), authCookieOptions(AUTH_COOKIE_MAX_AGE_SECONDS));
  return { ok: true, message: "" };
}


/** Sucursales donde trabaja un Encargado o Cajero (Fase 3c). */
export async function updateUserBranchesAction(userId: string, branchIds: string[]): Promise<UserActionState> {
  const token = await getAuthToken();
  if (!token) return { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };
  const result = await apiRequest<{ branch_ids: string[] }>(`/users/${encodeURIComponent(userId)}/branches`, {
    method: "PUT",
    token,
    body: { branch_ids: branchIds },
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  revalidatePath("/dashboard/settings", "layout");
  return { ok: true, message: "Sucursales guardadas" };
}
