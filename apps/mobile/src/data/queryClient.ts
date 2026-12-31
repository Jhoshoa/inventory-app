import NetInfo from "@react-native-community/netinfo";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { ApiError } from "./api";

/**
 * React Query para lo que se lee del servidor (ARQUITECTURA.md §2.4):
 * - sin red se pausa (no gasta batería reintentando) y vuelve a pedir al volver;
 * - al volver a la app refresca lo que está en pantalla.
 */
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((state) => setOnline(state.isConnected !== false)),
);

export function watchAppFocus() {
  const subscription = AppState.addEventListener("change", (status: AppStateStatus) => {
    if (Platform.OS !== "web") focusManager.setFocused(status === "active");
  });
  return () => subscription.remove();
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      // Errores de permiso, plan o sesión no se arreglan reintentando.
      retry: (failures, error) => !(error instanceof ApiError && [401, 402, 403, 404, 426].includes(error.status)) && failures < 2,
      // Con 429 se espera lo que pide el servidor (el cliente ya reintentó si era poco).
      retryDelay: (attempt, error) =>
        error instanceof ApiError && error.status === 429 && error.retryAfter !== undefined
          ? Math.min(error.retryAfter, 60) * 1000
          : Math.min(1000 * 2 ** attempt, 30_000),
    },
  },
});
