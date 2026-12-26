import { CameraView, useCameraPermissions, type BarcodeType } from "expo-camera";
import { useRouter } from "expo-router";
import { Camera, Check } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { Linking, StyleSheet, Vibration, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { openCatalog } from "@/data/db/database";
import { useStoreFormat } from "@/lib/format";
import { sessionScope, useSession } from "@/session/sessionStore";
import { AppText, Button, theme } from "@/ui";
import { cartSummary, toPosProduct, usePosCart } from "./cartStore";

const BARCODES: BarcodeType[] = ["ean13", "ean8", "upc_a", "upc_e", "code128", "code39", "qr"];
/** El mismo código seguido (la cámara lo lee varias veces por segundo) se ignora este tiempo. */
const SAME_CODE_MS = 1500;

export type ScanFeedback = { tone: "ok" | "error"; text: string } | null;

/**
 * Escanear en Vender: cada código leído suma una unidad a la venta, con vibración. La cámara
 * sigue abierta para el siguiente; "Listo" vuelve. Antes de pedir el permiso se explica para qué.
 */
export function ScanScreen() {
  const router = useRouter();
  const fmt = useStoreFormat();
  const [permission, requestPermission] = useCameraPermissions();
  const items = usePosCart((state) => state.items);
  const [feedback, setFeedback] = useState<ScanFeedback>(null);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const busy = useRef(false);

  const onCode = useCallback(async (code: string) => {
    const now = Date.now();
    if (busy.current || (code === last.current.code && now - last.current.at < SAME_CODE_MS)) return;
    busy.current = true;
    last.current = { code, at: now };
    try {
      setFeedback(await addScannedCode(code));
    } finally {
      busy.current = false;
    }
  }, []);

  if (!permission) return <View style={styles.dark} />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.explain}>
          <View style={styles.icon}>
            <Camera size={32} color={theme.colors.brand[600]} />
          </View>
          <AppText variant="title" style={styles.center} accessibilityRole="header">
            Escanear con la cámara
          </AppText>
          <AppText variant="body" tone="muted" style={styles.center}>
            La cámara solo se usa para leer el código de barras de tus productos. No se guardan fotos ni video.
          </AppText>
          {permission.canAskAgain ? (
            <Button title="Permitir cámara" onPress={() => void requestPermission()} testID="scan-allow" />
          ) : (
            <>
              <AppText variant="body" tone="muted" style={styles.center}>
                El permiso está negado. Actívalo en los ajustes del teléfono, o busca el producto por nombre o código.
              </AppText>
              <Button title="Abrir ajustes" onPress={() => void Linking.openSettings()} />
            </>
          )}
          <Button title="Buscar por nombre" variant="secondary" onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    );
  }

  const summary = cartSummary(items);
  return (
    <View style={styles.dark}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: BARCODES }}
        onBarcodeScanned={({ data }) => void onCode(data)}
      />
      <View style={styles.frame} pointerEvents="none" accessibilityElementsHidden>
        <View style={styles.window} />
      </View>
      <SafeAreaView style={styles.overlay} edges={["top", "bottom"]} pointerEvents="box-none">
        <AppText variant="bodyStrong" tone="inverse" style={styles.center}>
          Apunta al código de barras
        </AppText>
        <View style={styles.bottom}>
          {feedback ? (
            <View style={[styles.feedback, feedback.tone === "error" && styles.feedbackError]} accessibilityLiveRegion="assertive">
              <AppText variant="bodyStrong" tone={feedback.tone === "error" ? "danger" : "success"} numberOfLines={2}>
                {feedback.text}
              </AppText>
            </View>
          ) : null}
          <Button
            title={items.length === 0 ? "Listo" : `Listo · ${summary.units === 1 ? "1 unidad" : `${summary.units} unidades`} · ${fmt.formatCurrency(summary.total)}`}
            icon={<Check size={18} color={theme.colors.text.inverse} />}
            onPress={() => router.back()}
            testID="scan-done"
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

/** Busca el código en el catálogo del teléfono y suma una unidad a la venta. */
export async function addScannedCode(code: string): Promise<ScanFeedback> {
  const scope = sessionScope(useSession.getState().user);
  if (!scope) return null;
  const product = await (await openCatalog(scope)).findByCode(code);
  if (!product) {
    Vibration.vibrate([0, 80, 80, 80]);
    return { tone: "error", text: `No hay ningún producto con el código ${code}` };
  }
  const before = usePosCart.getState().items.find((item) => item.product.id === product.id)?.quantity ?? 0;
  usePosCart.getState().dispatch({ type: "add", product: toPosProduct(product) });
  const after = usePosCart.getState().items.find((item) => item.product.id === product.id)?.quantity ?? 0;
  if (after === before) {
    Vibration.vibrate([0, 80, 80, 80]);
    return { tone: "error", text: product.stock <= 0 ? `${product.name}: agotado` : `${product.name}: ya llevas todo el stock (${product.stock})` };
  }
  Vibration.vibrate(40);
  return { tone: "ok", text: `${product.name} · ${after} en la venta` };
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  dark: { flex: 1, backgroundColor: theme.colors.text.strong },
  explain: { flex: 1, justifyContent: "center", padding: theme.space.xl, gap: theme.space.lg },
  icon: {
    alignSelf: "center",
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.brand[50],
  },
  center: { textAlign: "center" },
  frame: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  window: { width: "78%", height: 180, borderRadius: theme.radius.card, borderWidth: 3, borderColor: theme.colors.text.inverse },
  overlay: { flex: 1, justifyContent: "space-between", padding: theme.space.lg },
  bottom: { gap: theme.space.md },
  feedback: {
    padding: theme.space.md,
    borderRadius: theme.radius.control,
    backgroundColor: theme.colors.status.successBg,
    borderWidth: 1,
    borderColor: theme.colors.status.successBorder,
  },
  feedbackError: { backgroundColor: theme.colors.status.dangerBg, borderColor: theme.colors.status.dangerBorder },
});
