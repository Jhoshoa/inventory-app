import { switchStoreRoute } from "@/lib/auth/switchStoreRoute";

export const dynamic = "force-dynamic";

/** Cambiar de tienda sin cerrar sesión (Fase 2): ver src/lib/auth/switchStoreRoute.ts. */
export const POST = switchStoreRoute;
