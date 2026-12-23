/**
 * Nombres de los roles de plataforma. Va en un módulo sin "use client" para que
 * las páginas de servidor lo lean como objeto (desde un módulo de cliente solo
 * llega una referencia y se mostraba "admin" en vez de "Administrador").
 */
export const PLATFORM_ROLE_TEXT: Record<string, string> = {
  admin: "Administrador",
  billing: "Cobros",
  support: "Soporte",
};
