import { photoUrl } from "@inventory/core/images";
import { productInitials, thumbColor } from "@inventory/core/products";
import { Image } from "expo-image";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { AppText, theme } from "@/ui";

/** Miniatura de la fila (como las tarjetas de la web): la foto, o las iniciales con un color fijo. */
export const ProductThumb = memo(function ProductThumb({ name, photoUrl: photoUrl_, size = 48 }: { name: string; photoUrl: string | null; size?: number }) {
  const color = thumbColor(name);
  // La miniatura cuadrada de 200 px, no la foto entera: ~10 KB en vez de ~150 KB por fila.
  const source = photoUrl(photoUrl_, "thumb");
  return (
    <View
      style={[styles.box, { width: size, height: size, backgroundColor: source ? theme.colors.app.surfaceMuted : color.bg }]}
      accessible={false}
      testID={source ? "product-thumb-photo" : "product-thumb-initials"}
    >
      {source ? (
        <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} cachePolicy="disk" recyclingKey={source} />
      ) : (
        <AppText variant="bodyStrong" style={{ color: color.fg }}>
          {productInitials(name)}
        </AppText>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { borderRadius: theme.radius.control, overflow: "hidden", alignItems: "center", justifyContent: "center" },
});
