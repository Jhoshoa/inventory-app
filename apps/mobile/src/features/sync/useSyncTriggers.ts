import NetInfo from "@react-native-community/netinfo";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { loadLocalState, syncNow } from "@/data/sync/syncEngine";
import { sessionScope, useSession } from "@/session/sessionStore";

const MIN_INTERVAL_MS = 60_000;
const PERIODIC_MS = 5 * 60_000;

/**
 * Cuándo se envían las ventas pendientes y se actualiza el catálogo (ARQUITECTURA.md §3.3):
 * al entrar o cambiar de tienda, al volver a la app (como mucho una vez por minuto), al
 * volver la red y cada 5 minutos con la app abierta (ventas guardadas sin red que esperan).
 */
export function useSyncTriggers() {
  const user = useSession((state) => state.user);
  const scope = sessionScope(user);
  const storeId = scope?.storeId;
  const branchId = scope?.branchId ?? null;
  const lastRun = useRef(0);

  useEffect(() => {
    if (!storeId) return;
    const run = (force = false) => {
      if (!force && Date.now() - lastRun.current < MIN_INTERVAL_MS) return;
      lastRun.current = Date.now();
      void syncNow();
    };
    let wasConnected: boolean | null = null;
    void loadLocalState().then(() => run(true));
    const appState = AppState.addEventListener("change", (status) => status === "active" && run());
    const net = NetInfo.addEventListener((state) => {
      const connected = state.isConnected !== false;
      if (wasConnected === false && connected) run(true);
      wasConnected = connected;
    });
    const timer = setInterval(() => AppState.currentState === "active" && run(), PERIODIC_MS);
    return () => {
      appState.remove();
      net();
      clearInterval(timer);
    };
  }, [storeId, branchId]);
}
