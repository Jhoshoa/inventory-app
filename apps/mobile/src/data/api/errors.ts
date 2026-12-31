/** Error de la API con un mensaje que se puede mostrar tal cual a la persona. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** network | timeout | unauthorized | update_required | read_only | rate_limited | http */
    readonly code: string,
    readonly detail?: unknown,
    /** Con 429: segundos hasta que el servidor vuelva a aceptar (Retry-After). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isOffline() {
    return this.code === "network" || this.code === "timeout";
  }
}

const GENERIC: Record<number, string> = {
  400: "Revisa los datos e intenta de nuevo.",
  401: "Tu sesión venció. Vuelve a entrar.",
  402: "Tu plan está en modo consulta: no se pueden hacer cambios.",
  403: "No tienes permiso para hacer esto.",
  404: "No se encontró lo que buscabas.",
  409: "Alguien cambió esto al mismo tiempo. Actualiza e intenta de nuevo.",
  422: "Revisa los datos e intenta de nuevo.",
  426: "Hay una versión nueva de la app. Actualízala desde la tienda.",
  429: "Hay muchas solicitudes seguidas. Intenta de nuevo en unos segundos.",
};

/** FastAPI responde {detail: "texto"} o {detail: [{msg}]}; algunos endpoints {error, detail}. */
export function messageFromBody(status: number, body: unknown): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail) && detail[0] && typeof detail[0] === "object" && "msg" in detail[0]) {
      return String((detail[0] as { msg: unknown }).msg).replace(/^Value error, /, "");
    }
  }
  if (status >= 500) return "El servidor tuvo un problema. Intenta de nuevo en un momento.";
  return GENERIC[status] ?? "Algo salió mal. Intenta de nuevo.";
}

export const OFFLINE_MESSAGE = "Sin conexión. Revisa tu internet e intenta de nuevo.";
