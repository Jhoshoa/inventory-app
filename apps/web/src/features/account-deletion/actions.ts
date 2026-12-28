import type { MyDeletion } from "@inventory/core/account";
import { errorMessage } from "@/features/platform/actions";
import type { ExecuteResult, PlatformDeletion } from "./types";

// Acciones desde el navegador, por el proxy /api/* (app/api/[...path]).

export type ActionResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

const OFFLINE = "Sin conexión. Revisa tu internet y prueba de nuevo.";

async function call<T>(method: "POST" | "DELETE", path: string, body?: unknown): Promise<ActionResult<T>> {
  try {
    const response = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, status: response.status, message: errorMessage(data) };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, status: 0, message: OFFLINE };
  }
}

const id = (value: string) => encodeURIComponent(value);

export const requestDeletion = (reason: string | null) =>
  call<MyDeletion>("POST", "me/account-deletion", { source: "web", reason });

export const cancelDeletion = () => call<MyDeletion>("DELETE", "me/account-deletion");

export const rejectDeletion = (requestId: string, note: string) =>
  call<PlatformDeletion>("POST", `platform/account-deletions/${id(requestId)}/reject`, { note });

export const executeDeletion = (requestId: string, confirmEmail: string) =>
  call<ExecuteResult>("POST", `platform/account-deletions/${id(requestId)}/execute`, { confirm_email: confirmEmail });

export const retryAuthDeletion = (requestId: string) =>
  call<PlatformDeletion>("POST", `platform/account-deletions/${id(requestId)}/retry-auth`);

/** Nombre del archivo que manda la API ("cuenta-1a2b3c4d.zip"), o uno por defecto. */
export function downloadName(disposition: string | null): string {
  const match = disposition?.match(/filename="?([^";]+)"?/i);
  return match?.[1] ?? "cuenta.zip";
}

/** Descarga el ZIP (y la API registra que se exportó: sin eso no se puede borrar). */
export async function exportDeletion(requestId: string): Promise<ActionResult<{ filename: string }>> {
  let response: Response;
  try {
    response = await fetch(`/api/platform/account-deletions/${id(requestId)}/export`, { method: "POST" });
  } catch {
    return { ok: false, status: 0, message: OFFLINE };
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    return { ok: false, status: response.status, message: errorMessage(data) };
  }
  const filename = downloadName(response.headers.get("content-disposition"));
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return { ok: true, data: { filename } };
}

/** El correo escrito coincide con el de la cuenta (sin espacios ni mayúsculas, como la API). */
export function emailMatches(typed: string, email: string): boolean {
  return typed.trim().toLowerCase() === email.trim().toLowerCase() && email.trim() !== "";
}
