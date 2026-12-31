export type ApiErrorCode =
  | "bad_request"
  | "unauthorized"
  /** 402: la tienda está en modo consulta o archivada (la sesión sigue válida). */
  | "payment_required"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation_error"
  | "server_error"
  | "network_error"
  | "import_error"
  /** 429: límite de peticiones (`retryAfter` dice cuántos segundos esperar). */
  | "rate_limited";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: unknown;
  /** Con 429: segundos hasta que la API vuelva a aceptar (`Retry-After`). */
  readonly retryAfter?: number;

  constructor({
    status,
    code,
    message,
    details,
    retryAfter,
  }: {
    status: number;
    code: ApiErrorCode;
    message: string;
    details?: unknown;
    retryAfter?: number;
  }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export function codeFromStatus(status: number): ApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 402) return "payment_required";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 422) return "validation_error";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "bad_request";
}

export async function errorFromResponse(response: Response): Promise<ApiError> {
  const details = await readBody(response);
  const message = getErrorMessage(details) ?? response.statusText ?? "Request failed";

  return new ApiError({
    status: response.status,
    code: codeFromStatus(response.status),
    message,
    details,
    retryAfter: retryAfterSeconds(response.headers.get("retry-after")) ?? undefined,
  });
}

/** `Retry-After` en segundos (número o fecha HTTP); null si no viene o no se entiende. */
export function retryAfterSeconds(header: string | null, now: number = Date.now()): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

async function readBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return response.json().catch(() => null);
  }

  return response.text().catch(() => null);
}

export async function readErrorMessage(
  response: Response,
  fallback = "Error inesperado",
): Promise<string> {
  try {
    const payload = await response.json();
    if (typeof payload?.message === "string") return payload.message;
    if (typeof payload?.detail === "string") return payload.detail;
  } catch {
    return fallback;
  }
  return fallback;
}

function getErrorMessage(details: unknown) {
  if (typeof details === "string" && details.length > 0) return details;
  if (!details || typeof details !== "object") return null;

  const maybeError = details as { detail?: unknown; message?: unknown; error?: unknown };

  if (typeof maybeError.detail === "string") return maybeError.detail;
  if (typeof maybeError.message === "string") return maybeError.message;
  if (typeof maybeError.error === "string") return maybeError.error;

  return null;
}
