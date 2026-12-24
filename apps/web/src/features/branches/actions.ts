"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { apiRequest } from "@/lib/api/client";
import { AUTH_COOKIE_MAX_AGE_SECONDS, authCookieOptions } from "@/lib/auth/cookies";
import { SESSION_COOKIE, getSession, serializeSession } from "@/lib/auth/session";
import { getAuthToken } from "@/lib/auth/session";
import type { AuthUser } from "@/lib/auth/types";
import type { Branch } from "./types";

export interface BranchActionResult {
  ok: boolean;
  message: string;
}

export interface BranchFields {
  name: string;
  address: string;
  phone: string;
}

const SESSION_ENDED = { ok: false, message: "Tu sesión terminó. Vuelve a entrar." };

async function send(path: string, method: "POST" | "PATCH", body?: unknown): Promise<BranchActionResult> {
  const token = await getAuthToken();
  if (!token) return SESSION_ENDED;
  const result = await apiRequest<Branch>(path, { method, token, body });
  if (!result.ok) return { ok: false, message: result.error.message };
  await renewSessionPlace(token);
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: result.data.name };
}

/**
 * Con una sucursal nueva, activada o desactivada cambia lo que dice la sesión (cuántas
 * tiene la persona, el nombre, o la sucursal misma si se desactivó en la que estaba):
 * se vuelve a pedir para que la franja y el selector lo muestren sin esperar a renovar.
 * Si falla, no pasa nada: la próxima renovación lo trae.
 */
async function renewSessionPlace(token: string) {
  const session = await getSession();
  if (!session?.storeId) return;
  const ask = (branchId: string | null) =>
    apiRequest<{ user: AuthUser }>("/session/context", {
      method: "POST",
      token,
      body: branchId ? { store_id: session.storeId, branch_id: branchId } : { store_id: session.storeId },
    });
  let result = await ask(session.branchId);
  // La sucursal de la sesión ya no está disponible (se desactivó): la de siempre.
  if (!result.ok && session.branchId) result = await ask(null);
  if (!result.ok) return;
  (await cookies()).set(SESSION_COOKIE, serializeSession(result.data.user), authCookieOptions(AUTH_COOKIE_MAX_AGE_SECONDS));
}

function fields(values: BranchFields) {
  return { name: values.name.trim(), address: values.address.trim(), phone: values.phone.trim() };
}

export async function createBranchAction(values: BranchFields) {
  return send("/branches", "POST", fields(values));
}

export async function updateBranchAction(id: string, values: BranchFields) {
  return send(`/branches/${encodeURIComponent(id)}`, "PATCH", fields(values));
}

export async function setBranchActiveAction(id: string, active: boolean) {
  return send(`/branches/${encodeURIComponent(id)}/${active ? "activate" : "deactivate"}`, "POST");
}
