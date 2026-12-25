/**
 * Países en los que se puede registrar un negocio (plan Internacional, I3).
 *
 * Espejo de `apps/backend/src/domain/entities/countries.py`: el registro todavía no tiene
 * sesión para pedirlos a la API. Una prueba del backend (`test_web_countries_mirror.py`)
 * falla si esta lista y la del backend dejan de coincidir. Sumar un país = una fila aquí y
 * otra allá.
 */
export interface RegisterCountry {
  code: string;
  name: string;
  currency: string;
}

export const REGISTER_COUNTRIES: readonly RegisterCountry[] = [
  { code: "BO", name: "Bolivia", currency: "BOB" },
  { code: "PE", name: "Perú", currency: "PEN" },
  { code: "CL", name: "Chile", currency: "CLP" },
  { code: "AR", name: "Argentina", currency: "ARS" },
  { code: "PY", name: "Paraguay", currency: "PYG" },
  { code: "CO", name: "Colombia", currency: "COP" },
  { code: "EC", name: "Ecuador", currency: "USD" },
  { code: "MX", name: "México", currency: "MXN" },
  { code: "BR", name: "Brasil", currency: "BRL" },
];

export const DEFAULT_REGISTER_COUNTRY = "BO";
