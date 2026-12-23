"use client";

import { setOfflineScope } from "./db";

/**
 * Dice de qué negocio, sucursal y persona son los datos sin conexión de esta pestaña. Se
 * fija al dibujar (no en un efecto): los efectos de la app (sincronizar, Vender) corren
 * después y ya encuentran la base correcta.
 */
export function OfflineScope({
  storeId,
  branchId = null,
  userId,
}: {
  storeId: string | null;
  branchId?: string | null;
  userId: string;
}) {
  if (typeof window !== "undefined") {
    setOfflineScope(storeId ? { storeId, branchId, userId } : null);
  }
  return null;
}
