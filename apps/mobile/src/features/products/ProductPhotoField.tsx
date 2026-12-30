import { photoUrl } from "@inventory/core/images";
import { Image } from "expo-image";
import { Camera } from "lucide-react-native";
import { Alert, Linking, StyleSheet, View } from "react-native";
import type { PhotoFile } from "@/data/queries/products";
import { AppText, Button, theme } from "@/ui";
import { pickProductPhoto, type PhotoSource } from "./photo";

/**
 * Foto del producto en el formulario (como la web): un cuadro con la foto y, al lado,
 * "Reemplazar foto" (o "Agregar foto") y "Quitar foto". Quien la usa decide si se sube
 * enseguida (editar) o después de crear el producto.
 */
export function ProductPhotoField({
  uri,
  busy = false,
  disabled = false,
  onPick,
  onRemove,
}: {
  /** Lo que se ve: la foto guardada o la recién elegida. */
  uri: string | null;
  busy?: boolean;
  disabled?: boolean;
  onPick: (photo: PhotoFile) => void | Promise<void>;
  onRemove: () => void | Promise<void>;
}) {
  async function choose(source: PhotoSource) {
    const picked = await pickProductPhoto(source);
    if (picked.status === "cancelled") return;
    if (picked.status === "denied") {
      Alert.alert(
        source === "camera" ? "Sin permiso de cámara" : "Sin permiso para tus fotos",
        "Actívalo en los ajustes del teléfono para agregar la foto.",
        picked.canAskAgain ? [{ text: "Entendido" }] : [{ text: "Cancelar", style: "cancel" }, { text: "Abrir ajustes", onPress: () => void Linking.openSettings() }],
      );
      return;
    }
    await onPick(picked.photo);
  }

  function pickMenu() {
    Alert.alert(uri ? "Reemplazar foto" : "Agregar foto", undefined, [
      { text: "Sacar foto", onPress: () => void choose("camera") },
      { text: "Elegir de la galería", onPress: () => void choose("library") },
      { text: "Cancelar", style: "cancel" },
    ]);
  }

  function confirmRemove() {
    Alert.alert("¿Quitar la foto?", "El producto queda sin foto en Vender y en el catálogo.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Quitar", style: "destructive", onPress: () => void onRemove() },
    ]);
  }

  return (
    <View style={styles.wrap}>
      <AppText variant="heading">Foto</AppText>
      <View style={styles.row}>
        <View style={styles.box} testID={uri ? "product-photo-image" : "product-photo-empty"}>
          {uri ? (
            <Image source={photoUrl(uri, "card")} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} accessibilityLabel="Foto del producto" />
          ) : (
            <Camera size={32} color={theme.colors.text.muted} />
          )}
        </View>
        <View style={styles.buttons}>
          <Button
            title={uri ? "Reemplazar foto" : "Agregar foto"}
            variant="secondary"
            onPress={pickMenu}
            loading={busy}
            disabled={disabled}
            testID="product-photo-pick"
          />
          {uri ? (
            <Button title="Quitar foto" variant="ghost" onPress={confirmRemove} disabled={disabled || busy} testID="product-photo-remove" />
          ) : null}
          <AppText variant="caption">Cuadrada se ve mejor en Vender y en el catálogo.</AppText>
        </View>
      </View>
    </View>
  );
}

const PHOTO_SIZE = 128;

const styles = StyleSheet.create({
  wrap: { gap: theme.space.md },
  row: { flexDirection: "row", gap: theme.space.md, alignItems: "center" },
  box: {
    width: PHOTO_SIZE,
    height: PHOTO_SIZE,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surfaceMuted,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  buttons: { flex: 1, gap: theme.space.sm },
});
