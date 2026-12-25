"use client";

import { createContext, useContext, type ReactNode } from "react";
import { storeFormat, type StoreFormat } from "./storeFormat";
import { BOLIVIA, type StoreLocale } from "./storeLocale";

const StoreLocaleContext = createContext<StoreLocale>(BOLIVIA);

/** El negocio de la página (de la sesión o, en el catálogo público, de la tienda). Va arriba
 * de todo lo que muestre montos u horas en componentes cliente. */
export function StoreFormatProvider({ locale, children }: { locale: StoreLocale | null | undefined; children: ReactNode }) {
  return <StoreLocaleContext.Provider value={locale ?? BOLIVIA}>{children}</StoreLocaleContext.Provider>;
}

/** Moneda, números y horas del negocio para un componente cliente. Sin proveedor (p. ej. un
 * test), Bolivia: lo de siempre. */
export function useStoreFormat(): StoreFormat {
  return storeFormat(useContext(StoreLocaleContext));
}
