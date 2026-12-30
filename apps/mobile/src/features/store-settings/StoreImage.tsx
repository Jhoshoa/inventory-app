import { photoUrl } from "@inventory/core/images";
import { Image } from "expo-image";
import { Alert, StyleSheet, View } from "react-native";
import { useStoreImage, type StoreImageKind } from "@/data/queries/store";
import { pickProductPhoto, type PhotoSource } from "@/features/products/photo";
import { AppText, Button, theme } from "@/ui";

/** Logo, portada o QR de pago de la tienda: sacar foto, elegir de la galería o quitar. */
export function StoreImage({ kind, label, url, disabled }: { kind: StoreImageKind; label: string; url: string | null; disabled: boolean }) {
  const upload = useStoreImage();

  async function pick(source: PhotoSource) {
    const result = await pickProductPhoto(source);
    if (result.status === "denied") {
      Alert.alert("Sin permiso", result.canAskAgain ? "Permite el acceso para elegir la imagen." : "Actívalo en los ajustes del teléfono.");
      return;
    }
    if (result.status === "ok") upload.mutate({ kind, photo: result.photo });
  }

  function choose() {
    Alert.alert(label, undefined, [
      { text: "Sacar foto", onPress: () => void pick("camera") },
      { text: "Elegir de la galería", onPress: () => void pick("library") },
      ...(url ? [{ text: "Quitar", style: "destructive" as const, onPress: () => upload.mutate({ kind, photo: null }) }] : []),
      { text: "Cancelar", style: "cancel" as const },
    ]);
  }

  return (
    <View style={styles.image}>
      {url ? <Image source={{ uri: photoUrl(url, "card")! }} style={styles.thumb} contentFit="cover" accessibilityLabel={label} /> : <View style={[styles.thumb, styles.empty]} />}
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{label}</AppText>
        {upload.error ? (
          <AppText variant="caption" tone="danger">
            {upload.error.message}
          </AppText>
        ) : (
          <AppText variant="caption">{url ? "Toca para cambiar" : "JPG, PNG o WEBP de hasta 5 MB"}</AppText>
        )}
      </View>
      <Button title={url ? "Cambiar" : "Subir"} variant="secondary" onPress={choose} loading={upload.isPending} disabled={disabled} testID={`image-${kind}`} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  image: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  thumb: { width: 56, height: 56, borderRadius: theme.radius.control },
  empty: { backgroundColor: theme.colors.app.surfaceMuted, borderWidth: 1, borderColor: theme.colors.app.border },
});
