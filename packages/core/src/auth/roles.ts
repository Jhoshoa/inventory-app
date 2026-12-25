/** Rol de la persona en el negocio (lo manda la API). Los roles nuevos llegan como texto. */
export type UserRole = "owner" | "manager" | "cashier" | string;
