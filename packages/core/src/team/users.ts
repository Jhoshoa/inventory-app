// Personas de la tienda (usuarios e invitaciones): tipos, textos y reglas de la web y el móvil.

export type UserRoleValue = "owner" | "manager" | "cashier";
export type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";

export interface UserResponse {
  id: string;
  email: string;
  store_id: string | null;
  full_name: string | null;
  role: UserRoleValue;
  is_active: boolean;
  /** "Último ingreso" (B3); null si nunca entró o con una API anterior. */
  last_login_at?: string | null;
  /** Sucursales donde trabaja (Fase 3c); null = todas (el Dueño). */
  branch_ids?: string[] | null;
}

export interface UserListResponse {
  items: UserResponse[];
  total: number;
  limit: number;
  offset: number;
}


export interface UserInvitationResponse {
  id: string;
  store_id: string;
  email: string;
  role: UserRoleValue;
  status: InvitationStatus;
  expires_at: string;
  invited_by_user_id: string;
  accepted_by_user_id: string | null;
  created_at: string | null;
  accepted_at: string | null;
  revoked_at: string | null;
  last_sent_at: string | null;
  send_count: number;
  /** Sucursales de la invitación (Fase 3c); vacía = la Principal. */
  branch_ids?: string[];
}

export interface UserInvitationCreated extends UserInvitationResponse {
  dev_invite_url: string | null;
}

export interface UserInvitationListResponse {
  items: UserInvitationResponse[];
  total: number;
  limit: number;
  offset: number;
}


export interface InviteCashierFormValues {
  email: string;
  role: UserRoleValue;
  /** Fase 3c: dónde trabajará (vacía = la Principal). */
  branch_ids?: string[];
}

export type InviteCashierState =
  | { ok: true; message: string; devInviteUrl: string | null; fieldErrors: Record<string, string> }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

export type UserActionState = {
  ok: boolean;
  message: string;
};

export interface AcceptInvitationFormValues {
  full_name: string;
  password: string;
}

export type AcceptInvitationState =
  | { ok: true }
  | { ok: false; message: string; fieldErrors: Record<string, string> };

import { formatTimeShort } from "../format/datetime";
import { businessDateKey, shiftDate } from "../sales/list";

// Usuarios y permisos (tableros A · Configuración y P10): textos de cada fila.

export const ROLE_LABEL = { owner: "Dueño", manager: "Encargado", cashier: "Cajero" } as const;

export function initials(user: Pick<UserResponse, "full_name" | "email">) {
  const source = user.full_name?.trim() || user.email.split("@")[0];
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
}

export function displayName(user: Pick<UserResponse, "full_name" | "email">) {
  return user.full_name?.trim() || user.email.split("@")[0];
}

/** "Ahora", "Hoy 11:30", "Ayer 09:10", "05/11/2026" o "Nunca entró". */
export function lastLoginText(iso: string | null | undefined, now: number, timeZone?: string) {
  if (!iso) return "Nunca entró";
  if (now - Date.parse(iso) < 5 * 60_000) return "Ahora";
  const day = businessDateKey(iso, timeZone);
  const today = businessDateKey(new Date(now), timeZone);
  if (day === today) return `Hoy ${formatTimeShort(iso, timeZone)}`;
  if (day === shiftDate(today, -1)) return `Ayer ${formatTimeShort(iso, timeZone)}`;
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/** "Invitación pendiente · vence en 6 días", "Vencida", "Revocada". */
export function invitationText(invitation: Pick<UserInvitationResponse, "status" | "expires_at">, now: number) {
  if (invitation.status === "revoked") return "Invitación revocada";
  if (invitation.status === "accepted") return "Invitación aceptada";
  const days = Math.ceil((Date.parse(invitation.expires_at) - now) / 86_400_000);
  if (invitation.status === "expired" || days <= 0) return "Invitación vencida";
  return `Invitación pendiente · vence en ${days === 1 ? "1 día" : `${days} días`}`;
}

export function isInvitationOpen(invitation: Pick<UserInvitationResponse, "status" | "expires_at">, now: number) {
  return invitation.status === "pending" && Date.parse(invitation.expires_at) > now;
}

/** Los mensajes de la API en palabras de la tienda. */
export function friendlyUserError(message: string) {
  const text = message.toLowerCase();
  if (text.includes("ultimo owner") || text.includes("último owner") || text.includes("last owner")) {
    return "Siempre debe quedar al menos un dueño activo.";
  }
  if (text.includes("ya existe") || text.includes("already")) return "Esa persona ya está en la tienda o tiene una invitación.";
  return message;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateInviteCashierForm(values: InviteCashierFormValues): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!values.email.trim()) {
    errors.email = "Escribe el correo de la persona";
  } else if (!EMAIL_RE.test(values.email)) {
    errors.email = "Ese correo no es válido. Ej.: ana@correo.com";
  }

  if (values.role !== "owner" && values.role !== "cashier" && values.role !== "manager") {
    errors.role = "Elige un rol";
  }

  return errors;
}
