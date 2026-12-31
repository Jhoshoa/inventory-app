import { useCameraPermissions } from "expo-camera";
import { Camera } from "lucide-react-native";
import { useRef } from "react";
import { Linking, Modal, StyleSheet, Vibration, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ScannerCamera } from "@/features/scanner/ScannerCamera";
import { AppText, Button, theme } from "@/ui";

/**
 * Lee UN código con la cámara y lo devuelve (para el código de barras al crear o editar un
 * producto). Se cierra solo al leerlo.
 */
export function CodeScannerModal({ visible, onCode, onClose }: { visible: boolean; onCode: (code: string) => void; onClose: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const done = useRef(false);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} onShow={() => {
        done.current = false;
      }}
    >
      {!permission ? (
        <View style={styles.dark} />
      ) : !permission.granted ? (
        <SafeAreaView style={styles.safe}>
          <View style={styles.explain}>
            <View style={styles.icon}>
              <Camera size={32} color={theme.colors.brand[600]} />
            </View>
            <AppText variant="title" style={styles.center} accessibilityRole="header">
              Leer el código con la cámara
            </AppText>
            <AppText variant="body" tone="muted" style={styles.center}>
              La cámara solo se usa para leer el código de barras del producto. No se guardan fotos ni video.
            </AppText>
            {permission.canAskAgain ? (
              <Button title="Permitir cámara" onPress={() => void requestPermission()} />
            ) : (
              <>
                <AppText variant="body" tone="muted" style={styles.center}>
                  El permiso está negado. Actívalo en los ajustes del teléfono o escribe el código a mano.
                </AppText>
                <Button title="Abrir ajustes" onPress={() => void Linking.openSettings()} />
              </>
            )}
            <Button title="Escribirlo a mano" variant="secondary" onPress={onClose} />
          </View>
        </SafeAreaView>
      ) : (
        <View style={styles.dark}>
          <ScannerCamera
            onCode={(data) => {
              // La cámara lee el mismo código varias veces por segundo: solo vale la primera.
              if (done.current) return;
              done.current = true;
              Vibration.vibrate(60);
              onCode(data);
            }}
          />
          <SafeAreaView style={styles.overlay} edges={["top", "bottom"]} pointerEvents="box-none">
            <AppText variant="bodyStrong" tone="inverse" style={styles.center}>
              Apunta al código de barras del producto
            </AppText>
            <Button title="Cancelar" variant="secondary" onPress={onClose} />
          </SafeAreaView>
        </View>
      )}
    </Modal>
  );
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
    backgroundColor: theme.colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  overlay: { flex: 1, justifyContent: "space-between", padding: theme.space.lg },
});
