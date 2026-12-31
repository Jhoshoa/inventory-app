import { getAuthToken, getSessionBranchId, getSessionStoreId } from "@/lib/auth/session";
import { getBackendApiUrl } from "@/lib/env/server";
import { clientIpFromHeaders, forwardedForHeaders } from "@/lib/http/clientIp";

// user-agent: el registro de Plataforma guarda desde qué equipo se hizo cada acción
// (sin esto llegaba el del servidor web, "node").
// x-store-id: el negocio que propone el navegador (p. ej. el de una venta sin conexión);
// la API lo valida contra la persona del token (plan de sucursales §3.6). Si no viene, el
// de la sesión de este equipo (Fase 2).
// x-branch-id: la sucursal de una venta sin conexión o de la descarga (Fase 1d); igual.
const FORWARDED_REQUEST_HEADERS = ["accept", "content-type", "user-agent", "x-store-id", "x-branch-id"] as const;
// content-disposition: para descargar archivos (p. ej. CSV de pagos de Plataforma) con su nombre.
const FORWARDED_RESPONSE_HEADERS = ["content-type", "content-disposition", "retry-after"] as const;

// La renovacion de tokens vencidos la hace el middleware antes de llegar aca
// (es el unico lugar que puede reescribir las cookies). Un 401 del backend se
// devuelve tal cual: quien llamo decide que hacer, en vez de recibir el HTML
// de la pagina de login como respuesta a un fetch.
export async function proxyRequest(
  request: Request,
  params: { path: string[] },
) {
  const target = buildBackendUrl(request.url, params.path);
  const headers = await buildProxyHeaders(request.headers);

  const isGetOrHead = request.method === "GET" || request.method === "HEAD";
  const body = isGetOrHead ? undefined : await request.clone().arrayBuffer();

  const response = await fetch(target, {
    method: request.method,
    headers,
    body,
    cache: "no-store",
  });

  const responseHeaders = new Headers();
  for (const header of FORWARDED_RESPONSE_HEADERS) {
    const value = response.headers.get(header);
    if (value) responseHeaders.set(header, value);
  }

  if (response.status === 204) {
    return new Response(null, { status: 204, headers: responseHeaders });
  }

  return new Response(await response.arrayBuffer(), {
    status: response.status,
    headers: responseHeaders,
  });
}

export function buildBackendUrl(requestUrl: string, path: string[]) {
  const incoming = new URL(requestUrl);
  const target = new URL(`/api/v1/${path.join("/")}`, getBackendApiUrl());
  target.search = incoming.search;
  return target;
}

async function buildProxyHeaders(source: Headers) {
  const headers = new Headers();

  for (const header of FORWARDED_REQUEST_HEADERS) {
    const value = source.get(header);
    if (value) headers.set(header, value);
  }

  for (const [name, value] of Object.entries(forwardedForHeaders(clientIpFromHeaders(source)))) {
    headers.set(name, value);
  }

  const token = await getAuthToken();
  if (token) {
    headers.set("authorization", `Bearer ${token}`);
    // Sin tienda propuesta por el navegador, la de la sesión de este equipo (Fase 2), y
    // lo mismo con la sucursal (Fase 3b), solo si es la tienda de la sesión.
    const proposedStore = headers.get("x-store-id");
    const storeId = await getSessionStoreId();
    if (!proposedStore && storeId) headers.set("x-store-id", storeId);
    if (!headers.has("x-branch-id") && (!proposedStore || proposedStore === storeId)) {
      const branchId = await getSessionBranchId();
      if (branchId) headers.set("x-branch-id", branchId);
    }
  }

  return headers;
}
