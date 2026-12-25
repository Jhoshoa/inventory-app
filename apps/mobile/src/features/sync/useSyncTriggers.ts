import NetInfo from "@react-native-community/netinfo";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { loadCatalogState, pullCatalog } from "@/data/sync/catalogSync";
import { sessionScope, useSession } from "@/session/sessionStore";

const MIN_INTERVAL_MS = 60_000;

/**
 * Cuándo se actualiza el catálogo (ARQUITECTURA.md §3.3): al entrar o cambiar de tienda,
 * al volver a la app (como mucho una vez por minuto) y al volver la red.
 */
export function useSyncTriggers() {
  const user = useSession((state) => state.user);
  const scope = sessionScope(user);
  const storeId = scope?.storeId;
  const branchId = scope?.branchId ?? null;
  const lastRun = useRef(0);

  useEffect(() => {
    if (!storeId) return;
    const current = { storeId, branchId };
    const run = (force = false) => {
      if (!force && Date.now() - lastRun.current < MIN_INTERVAL_MS) return;
      lastRun.current = Date.now();
      void pullCatalog(current);
    };
    let wasConnected: boolean | null = null;
    void loadCatalogState(current).then(() => run(true));
    const appState = AppState.addEventListener("change", (status) => status === "active" && run());
    const net = NetInfo.addEventListener((state) => {
      const connected = state.isConnected !== false;
      if (wasConnected === false && connected) run(true);
      wasConnected = connected;
    });
    return () => {
      appState.remove();
      net();
    };
  }, [storeId, branchId]);
}
