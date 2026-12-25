import { Image } from "expo-image";
import { Stack, useLocalSearchParams } from "expo-router";
import { Package } from "lucide-react-native";
import { ScrollView, StyleSheet, View } from "react-native";
import { useStoreFormat } from "@/lib/format";
import { AppText, Badge, Card, EmptyState, Skeleton, theme } from "@/ui";
import { quantity, stockBadge } from "./stock";
import { useCatalogProduct } from "./useCatalog";

const LOCATION_KIND: Record<string, string> = { display: "Exhibición", storage: "Depósito" };

/** Detalle de un producto (solo lectura en esta tanda; editar llega en M5). */
export function ProductDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const fmt = useStoreFormat();
  const { data: product, isPending } = useCatalogProduct(id);

  if (isPending) {
    return (
      <View style={styles.content}>
        <Skeleton height={180} radius={theme.radius.card} />
        <Skeleton width="70%" height={24} />
        <Skeleton width="40%" height={18} />
      </View>
    );
  }
  if (!product) {
    return <EmptyState title="Este producto ya no está" body="Puede que lo hayan borrado. Actualiza el catálogo." />;
  }

  const badge = stockBadge(product);
  const discounted = Number(product.effectivePrice) < Number(product.price);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: product.name }} />
      <View style={styles.photo}>
        {product.photoUrl ? (
          <Image source={product.photoUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="disk" accessibilityLabel={`Foto de ${product.name}`} />
        ) : (
          <Package size={48} color={theme.colors.text.disabled} />
        )}
      </View>
      <View style={styles.titleBlock}>
        <AppText variant="title">{product.name}</AppText>
        <View style={styles.priceRow}>
          <AppText variant="display" tone="brand" style={styles.money}>
            {fmt.formatCurrency(product.effectivePrice)}
          </AppText>
          {discounted ? (
            <AppText variant="body" tone="muted" style={styles.strike}>
              {fmt.formatCurrency(product.price)}
            </AppText>
          ) : null}
        </View>
        {discounted && product.discountEndsAt ? (
          <AppText variant="caption">Descuento hasta el {fmt.formatDateLong(product.discountEndsAt)}</AppText>
        ) : null}
        <Badge label={badge.label} tone={badge.tone} />
      </View>
      <Card padded={false}>
        <Detail label="Stock en esta sucursal" value={quantity(product.stock, product.unit)} />
        <Detail label="Avisar desde" value={quantity(product.minStock, product.unit)} />
        <Detail label="Código" value={product.sku} />
        <Detail label="Código de barras" value={product.qrCode} />
        <Detail label="Categoría" value={product.category} />
        {product.locations.map((location, index) => (
          <Detail key={index} label={LOCATION_KIND[location.kind] ?? "Ubicación"} value={location.label} />
        ))}
      </Card>
      <AppText variant="caption" style={styles.center}>
        Para editar el producto, usa la web por ahora.
      </AppText>
    </ScrollView>
  );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.detail} accessible accessibilityLabel={`${label}: ${value}`}>
      <AppText variant="caption">{label}</AppText>
      <AppText variant="bodyStrong" style={styles.detailValue}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg },
  photo: {
    height: 200,
    borderRadius: theme.radius.card,
    backgroundColor: theme.colors.app.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  titleBlock: { gap: theme.space.sm },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: theme.space.sm },
  money: { fontVariant: ["tabular-nums"] },
  strike: { textDecorationLine: "line-through" },
  detail: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.space.lg,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.app.border,
  },
  detailValue: { flexShrink: 1, textAlign: "right" },
  center: { textAlign: "center" },
});
