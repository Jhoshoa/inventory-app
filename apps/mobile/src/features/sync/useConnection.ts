import { useNetInfo } from "@react-native-community/netinfo";

/** true/false; null mientras el sistema todavía no sabe (no se muestra "sin conexión" de más). */
export function useIsOnline(): boolean | null {
  const { isConnected } = useNetInfo();
  return isConnected;
}
