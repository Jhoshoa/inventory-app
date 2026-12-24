import { cookies as requestCookies } from "next/headers";
import { SESSION_COOKIE, branchIdFromSession, storeIdFromSession } from "@/lib/auth/cookies";
import { getAuthToken } from "@/lib/auth/session";
import { getBackendApiUrl } from "@/lib/env/server";

const FORWARDED_CSV_HEADERS = ["content-type", "content-disposition"] as const;

export async function proxyCsvExport(request: Request, exportPath: string) {
  const token = await getAuthToken();

  if (!token) {
    return Response.json(
      { message: "No session", code: "unauthorized" },
      { status: 401 },
    );
  }

  const place = placeHeaders((await requestCookies()).get(SESSION_COOKIE)?.value);
  const response = await fetch(buildExportBackendUrl(request.url, exportPath), {
    headers: { authorization: `Bearer ${token}`, ...place },
    cache: "no-store",
  });

  const headers = new Headers();
  for (const header of FORWARDED_CSV_HEADERS) {
    const value = response.headers.get(header);
    if (value) headers.set(header, value);
  }

  if (!response.ok) {
    return Response.json(
      { message: await readErrorMessage(response), code: "export_error" },
      { status: response.status },
    );
  }

  return new Response(await response.arrayBuffer(), {
    status: response.status,
    headers,
  });
}

/**
 * La tienda y la sucursal de la sesión de este equipo, como en `apiRequest` (Fase 2 y 3b):
 * sin ellas la descarga salía de la tienda o sucursal por defecto, no de la elegida aquí.
 */
export function placeHeaders(sessionCookie: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  const storeId = storeIdFromSession(sessionCookie);
  const branchId = branchIdFromSession(sessionCookie);
  if (storeId) headers["x-store-id"] = storeId;
  if (storeId && branchId) headers["x-branch-id"] = branchId;
  return headers;
}

export function buildExportBackendUrl(requestUrl: string, exportPath: string) {
  const incoming = new URL(requestUrl);
  const target = new URL(`/api/v1/exports/${exportPath}`, getBackendApiUrl());
  target.search = incoming.search;
  return target;
}

async function readErrorMessage(response: Response) {
  try {
    const payload = await response.json();
    if (typeof payload?.detail === "string") return payload.detail;
    if (typeof payload?.message === "string") return payload.message;
  } catch {
    return "No se pudo exportar el archivo";
  }

  return "No se pudo exportar el archivo";
}
