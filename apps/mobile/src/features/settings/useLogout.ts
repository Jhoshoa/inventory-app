import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-native";
import { flushNow, useSyncStatus } from "@/data/sync/syncEngine";
import { logout } from "@/session/auth";

/**
 * Antes de cambiar de tienda o cerrar sesión se intenta enviar lo pendiente. Devuelve cuántas
 * ventas quedarían sin enviar (sin red o rechazadas).
 */
export async function unsentAfterTrying(): Promise<number> {
  await flushNow().catch(() => undefined);
  const state = useSyncStatus.getState();
  return state.pending + state.conflicts;
}

/** Cerrar sesión (Más y Mi perfil): avisa si hay ventas sin enviar, que se perderían. */
export function useLogout() {
  const queryClient = useQueryClient();
  const [leaving, setLeaving] = useState(false);

  async function confirmLogout() {
    setLeaving(true);
    const unsent = await unsentAfterTrying();
    setLeaving(false);
    Alert.alert(
      unsent > 0 ? (unsent === 1 ? "Hay 1 venta sin enviar" : `Hay ${unsent} ventas sin enviar`) : "¿Cerrar sesión?",
      unsent > 0
        ? "Si cierras sesión ahora se borran de este teléfono y NO se registran. Conéctate a internet y espera a que se envíen, o revísalas en Ventas por revisar."
        : "Se borra de este teléfono el catálogo de la tienda. Vuelve a bajarse al entrar.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: unsent > 0 ? "Cerrar y borrarlas" : "Cerrar sesión",
          style: "destructive",
          onPress: async () => {
            setLeaving(true);
            await logout();
            queryClient.clear();
          },
        },
      ],
    );
  }

  return { leaving, confirmLogout };
}
