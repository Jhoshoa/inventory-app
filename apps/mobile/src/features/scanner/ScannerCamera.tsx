import { CameraView, type BarcodeType } from "expo-camera";
import { Flashlight, FlashlightOff } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText, theme } from "@/ui";
import { useScannerPrefs, zoomValue, ZOOM_LEVELS } from "./scannerPrefs";

export const SCANNER_BARCODES: BarcodeType[] = ["ean13", "ean8", "upc_a", "upc_e", "code128", "code39", "qr"];

/** Sin leer nada en este tiempo se muestra cómo ayudar al lector. */
const TIP_AFTER_MS = 5000;

/**
 * La cámara del lector con lo que la hace leer mejor: acercar (para códigos chicos), linterna
 * (poca luz, códigos de colores claros) y un consejo si tarda. Todo es de esta pantalla: al
 * cerrarla, la cámara del teléfono queda como estaba y la linterna se apaga.
 *
 * Lee con el lector del sistema (ML Kit en Android, AVFoundation en iOS), con enfoque continuo.
 */
export function ScannerCamera({ onCode }: { onCode: (code: string) => void }) {
  const zoom = useScannerPrefs((state) => state.zoom);
  const setZoom = useScannerPrefs((state) => state.setZoom);
  const load = useScannerPrefs((state) => state.load);
  const [torch, setTorch] = useState(false);
  const [showTip, setShowTip] = useState(false);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const startTipTimer = () => {
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => setShowTip(true), TIP_AFTER_MS);
  };
  const restartTip = () => {
    setShowTip(false);
    startTipTimer();
  };

  useEffect(() => {
    startTipTimer();
    return () => {
      if (tipTimer.current) clearTimeout(tipTimer.current);
    };
  }, []);

  return (
    <>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        zoom={zoomValue(zoom)}
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: SCANNER_BARCODES }}
        onBarcodeScanned={({ data }) => {
          if (!data) return;
          restartTip();
          onCode(data);
        }}
      />
      <View style={styles.frame} pointerEvents="box-none">
        <View style={styles.window} pointerEvents="none" accessibilityElementsHidden />
        <View style={styles.controls}>
          <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="Acercar la imagen">
            {ZOOM_LEVELS.map((level) => {
              const selected = level.id === zoom;
              return (
                <Pressable
                  key={level.id}
                  testID={`scanner-zoom-${level.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setZoom(level.id)}
                  style={[styles.pill, selected && styles.pillOn]}
                  hitSlop={6}
                >
                  <AppText variant="label" style={selected ? styles.textOn : styles.text}>
                    {level.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="scanner-torch"
            accessibilityRole="switch"
            accessibilityLabel="Linterna"
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch((on) => !on)}
            style={[styles.torch, torch && styles.pillOn]}
            hitSlop={6}
          >
            {torch ? <Flashlight size={20} color={theme.colors.text.strong} /> : <FlashlightOff size={20} color={theme.colors.text.inverse} />}
          </Pressable>
        </View>
        {showTip ? (
          <View style={styles.tip} testID="scanner-tip" accessibilityLiveRegion="polite">
            <AppText variant="caption" style={styles.text}>
              ¿No lo lee? Aleja un poco el celular y toca «Cerca». Con poca luz, prende la linterna. En bolsas brillantes,
              inclínalo para evitar el reflejo.
            </AppText>
          </View>
        ) : null}
      </View>
    </>
  );
}

const translucent = "rgba(15, 23, 42, 0.72)";

const styles = StyleSheet.create({
  frame: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: theme.space.md },
  window: { width: "78%", height: 180, borderRadius: theme.radius.card, borderWidth: 3, borderColor: theme.colors.text.inverse },
  controls: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  group: { flexDirection: "row", borderRadius: 999, backgroundColor: translucent, padding: 3, gap: 2 },
  pill: { minHeight: 40, paddingHorizontal: theme.space.md, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  pillOn: { backgroundColor: theme.colors.text.inverse },
  torch: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: translucent },
  text: { color: theme.colors.text.inverse },
  textOn: { color: theme.colors.text.strong },
  tip: { maxWidth: "86%", padding: theme.space.md, borderRadius: theme.radius.control, backgroundColor: translucent },
});
