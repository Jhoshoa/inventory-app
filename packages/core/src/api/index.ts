// Tipos de la API generados desde apps/backend/openapi.json (plan móvil C4).
// Regenerar: `pnpm --filter @inventory/core api:types`. El CI falla si quedaron viejos.
import type { components } from "./schema";

export type { components, operations, paths } from "./schema";

/** Esquemas de la API por nombre: `ApiSchema<"ProductResponseDTO">`. */
export type ApiSchema<Name extends keyof components["schemas"]> = components["schemas"][Name];

/**
 * Una respuesta tal como llega: FastAPI documenta como opcional (`?`) todo campo con valor
 * por defecto, pero al responder siempre lo manda (con `null` si no tiene). El backend no usa
 * `exclude_none`/`exclude_unset`; si empezara a usarlo, esto dejaría de ser cierto.
 */
export type Served<T> = T extends readonly (infer Item)[]
  ? Served<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]-?: Served<Exclude<T[Key], undefined>> }
    : T;

/** Falla la compilación si `Actual` no se puede usar como `Expected`. */
export type Fits<Actual extends Expected, Expected> = [Actual, Expected];
