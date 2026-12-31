import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { create } from "zustand";

/**
 * El acercamiento del lector con cámara. Sirve para los códigos chicos: el celular no
 * enfoca a menos de ~10 cm, así que en vez de pegarlo al código se aleja y se acerca la
 * imagen, como hace un lector dedicado con su foco fijo.
 *
 * `zoom` de expo-camera es un número 0–1 que cada sistema convierte distinto: en Android es
 * una parte del zoom máximo (lineal); en iOS, una curva. Estos valores dan más o menos 2× y
 * 3× en los dos.
 */
export type ScannerZoom = "normal" | "near" | "nearer";

export const ZOOM_LEVELS: { id: ScannerZoom; label: string; value: number }[] = [
  { id: "normal", label: "Normal", value: 0 },
  { id: "near", label: "Cerca", value: Platform.OS === "ios" ? 0.16 : 0.25 },
  { id: "nearer", label: "Más cerca", value: Platform.OS === "ios" ? 0.26 : 0.4 },
];

export function zoomValue(id: ScannerZoom): number {
  return ZOOM_LEVELS.find((level) => level.id === id)?.value ?? 0;
}

const KEY = "inv.scanner_zoom";

/**
 * Se recuerda el último acercamiento (en esta app, no en la cámara del teléfono). La
 * linterna no: se apaga siempre al cerrar el lector, para no gastar batería.
 */
export const useScannerPrefs = create<{ zoom: ScannerZoom; loaded: boolean; setZoom: (zoom: ScannerZoom) => void; load: () => Promise<void> }>(
  (set, get) => ({
    zoom: "normal",
    loaded: false,
    setZoom: (zoom) => {
      set({ zoom });
      void SecureStore.setItemAsync(KEY, zoom).catch(() => undefined);
    },
    load: async () => {
      if (get().loaded) return;
      try {
        const saved = await SecureStore.getItemAsync(KEY);
        if (saved && ZOOM_LEVELS.some((level) => level.id === saved)) set({ zoom: saved as ScannerZoom });
      } catch {
        // Sin el valor guardado se usa "Normal".
      }
      set({ loaded: true });
    },
  }),
);
